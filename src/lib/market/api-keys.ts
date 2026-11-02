// Developer API keys and metering for the MCP server. Each key gets FREE_CHECKS a calendar month,
// then pays PRICE_PER_CHECK from a prepaid USDC balance. Top-ups are plain USDC transfers to the
// treasury, found on chain by a Solana Pay reference and credited once.
import { createTransferCheckedInstruction } from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import { and, desc, eq, gte, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { memoText, sha256Hex } from "../canonical";
import { feePayer, treasury, usdcMint } from "../env";
import { randomToken } from "../crypto";
import { HttpError } from "../http";
import { formatUsdc, fromUsdc, USDC_DECIMALS } from "../money";
import { connection } from "../solana/connection";
import { memoInstruction } from "../solana/memo";
import { compile } from "../solana/settlement";
import { ata, usdcBalance } from "../solana/usdc";

export const FREE_CHECKS = 100;
export const PRICE_PER_CHECK = fromUsdc(0.1);
export const MIN_TOPUP = fromUsdc(1);
export const MAX_TOPUP = fromUsdc(10_000);

export type ApiKey = typeof schema.apiKeys.$inferSelect;

const hashKey = (key: string) => sha256Hex(key);
const month = (d = new Date()) => d.toISOString().slice(0, 7);

export async function createApiKey(input: { name: string; contact?: string }) {
  const key = `vcx_${randomToken(24)}`;
  const [row] = await db()
    .insert(schema.apiKeys)
    .values({ name: input.name, contact: input.contact ?? null, prefix: key.slice(0, 12), keyHash: hashKey(key) })
    .returning();
  return { key, row };
}

export async function keyFromToken(token: string | undefined): Promise<ApiKey | null> {
  if (!token?.startsWith("vcx_")) return null;
  const row = await db().query.apiKeys.findFirst({ where: eq(schema.apiKeys.keyHash, hashKey(token)) });
  return row && !row.revokedAt ? row : null;
}

// Charges one check: from this month's free allowance if any is left, otherwise from the balance.
// Both are single conditional updates, so concurrent calls can't overspend.
export async function chargeCheck(keyId: string, tool: string) {
  const m = month();
  const [free] = await db()
    .update(schema.apiKeys)
    .set({
      freeUsed: sql`case when ${schema.apiKeys.freeMonth} = ${m} then ${schema.apiKeys.freeUsed} + 1 else 1 end`,
      freeMonth: m,
    })
    .where(and(eq(schema.apiKeys.id, keyId), sql`(${schema.apiKeys.freeMonth} <> ${m} or ${schema.apiKeys.freeUsed} < ${FREE_CHECKS})`))
    .returning();
  let cost = 0n;
  if (!free) {
    const [paid] = await db()
      .update(schema.apiKeys)
      .set({ balanceUsdc: sql`${schema.apiKeys.balanceUsdc} - ${PRICE_PER_CHECK}` })
      .where(and(eq(schema.apiKeys.id, keyId), gte(schema.apiKeys.balanceUsdc, PRICE_PER_CHECK)))
      .returning();
    if (!paid) {
      throw new HttpError(
        `This key has used its ${FREE_CHECKS} free checks this month and has no credit left. Top up with USDC (top_up_credits, or POST /api/keys/topup); checks cost ${formatUsdc(PRICE_PER_CHECK)} USDC each.`,
        402,
      );
    }
    cost = PRICE_PER_CHECK;
  }
  await db().insert(schema.apiUsage).values({ keyId, tool, costUsdc: cost });
  return { cost };
}

export async function accountFor(key: ApiKey) {
  await confirmTopups(key.id);
  const row = (await db().query.apiKeys.findFirst({ where: eq(schema.apiKeys.id, key.id) }))!;
  const freeUsed = row.freeMonth === month() ? row.freeUsed : 0;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const usage = await db()
    .select({ tool: schema.apiUsage.tool, calls: sql<number>`count(*)::int`, spent: sql<string>`coalesce(sum(${schema.apiUsage.costUsdc}), 0)::text` })
    .from(schema.apiUsage)
    .where(and(eq(schema.apiUsage.keyId, key.id), gte(schema.apiUsage.createdAt, since)))
    .groupBy(schema.apiUsage.tool);
  const topups = await db().query.apiTopups.findMany({ where: eq(schema.apiTopups.keyId, key.id), orderBy: desc(schema.apiTopups.createdAt), limit: 10 });
  return {
    name: row.name,
    key_prefix: row.prefix,
    free_checks_left_this_month: Math.max(0, FREE_CHECKS - freeUsed),
    balance_usdc: formatUsdc(row.balanceUsdc),
    paid_checks_left: Number(row.balanceUsdc / PRICE_PER_CHECK),
    price_per_check_usdc: formatUsdc(PRICE_PER_CHECK),
    last_30_days: usage.map((u) => ({ tool: u.tool, calls: u.calls, spent_usdc: formatUsdc(BigInt(u.spent)) })),
    topups: topups.map((t) => ({ amount_usdc: formatUsdc(t.amountUsdc), status: t.status, tx: t.txSig, at: t.createdAt })),
  };
}

// A top-up the developer's wallet signs: USDC to the treasury, tagged with a reference. VeriChainX
// pays the network fee. Also returns a Solana Pay link for paying from any wallet.
export async function prepareTopup(key: ApiKey, payerWallet: string | undefined, amountUsdc: number) {
  const amount = fromUsdc(amountUsdc);
  if (amount < MIN_TOPUP || amount > MAX_TOPUP) throw new HttpError(`Top up between ${formatUsdc(MIN_TOPUP)} and ${formatUsdc(MAX_TOPUP)} USDC`);
  const reference = Keypair.generate().publicKey;
  const [topup] = await db().insert(schema.apiTopups).values({ keyId: key.id, amountUsdc: amount, reference: reference.toBase58() }).returning();
  const decimal = (Number(amount) / 10 ** USDC_DECIMALS).toString();
  const pay_url = `solana:${treasury().toBase58()}?amount=${decimal}&spl-token=${usdcMint().toBase58()}&reference=${reference.toBase58()}&label=VeriChainX&message=${encodeURIComponent("API credit")}`;

  let transaction: string | null = null;
  if (payerWallet) {
    let payer: PublicKey;
    try {
      payer = new PublicKey(payerWallet);
    } catch {
      throw new HttpError("payer_wallet is not a valid Solana address");
    }
    const balance = await usdcBalance(payer);
    if (balance < amount) throw new HttpError(`Not enough USDC: the wallet holds ${formatUsdc(balance)}`, 402);
    const pay = createTransferCheckedInstruction(ata(payer), usdcMint(), ata(treasury()), payer, amount, USDC_DECIMALS);
    pay.keys.push({ pubkey: reference, isSigner: false, isWritable: false });
    const ixs = [pay, memoInstruction(memoText({ t: "api_topup", k: key.prefix, id: topup.id }))];
    const { blockhash } = await connection().getLatestBlockhash("confirmed");
    const tx = compile(ixs, feePayer().publicKey, blockhash);
    tx.sign([feePayer()]);
    transaction = Buffer.from(tx.serialize()).toString("base64");
  }
  return { topup_id: topup.id, amount_usdc: formatUsdc(amount), checks: Number(amount / PRICE_PER_CHECK), reference: reference.toBase58(), pay_url, transaction };
}

// Credits any pending top-up whose transfer landed. A transfer counts only if the treasury's USDC
// account grew by at least the amount in that transaction.
export async function confirmTopups(keyId: string) {
  const pending = await db().query.apiTopups.findMany({ where: and(eq(schema.apiTopups.keyId, keyId), eq(schema.apiTopups.status, "pending")) });
  const treasuryAta = ata(treasury()).toBase58();
  for (const t of pending) {
    const sigs = await connection().getSignaturesForAddress(new PublicKey(t.reference), { limit: 5 }, "confirmed");
    for (const s of sigs.filter((x) => !x.err)) {
      const tx = await connection().getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      if (!tx?.meta || tx.meta.err) continue;
      const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
      const amountAt = (list: typeof tx.meta.preTokenBalances) =>
        BigInt(list?.find((b) => keys[b.accountIndex] === treasuryAta && b.mint === usdcMint().toBase58())?.uiTokenAmount.amount ?? "0");
      if (amountAt(tx.meta.postTokenBalances) - amountAt(tx.meta.preTokenBalances) < t.amountUsdc) continue;
      const [done] = await db()
        .update(schema.apiTopups)
        .set({ status: "paid", txSig: s.signature })
        .where(and(eq(schema.apiTopups.id, t.id), eq(schema.apiTopups.status, "pending")))
        .returning();
      if (done) {
        await db().update(schema.apiKeys).set({ balanceUsdc: sql`${schema.apiKeys.balanceUsdc} + ${t.amountUsdc}` }).where(eq(schema.apiKeys.id, keyId));
      }
      break;
    }
  }
}
