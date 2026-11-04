// Shopify claim flow (§11.3): orders/paid creates a claim with a one-time code sent to the order
// email; the claim Blink moves the NFT from the merchant's vault to the claimer's wallet, once.
import { PublicKey } from "@solana/web3.js";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { randomInt } from "node:crypto";

import { db, schema } from "@/db";
import { canonicalJson, sha256Hex } from "../canonical";
import { safeEqual } from "../crypto";
import { appUrl, cluster, feePayer, settlementKey } from "../env";
import { sendMail } from "../mail";
import { getAssetInfo } from "../solana/assets";
import { connection } from "../solana/connection";
import { assertMatchesTemplate, claimInstructions, compile, guardAndSign } from "../solana/settlement";
import type { Item } from "./items";
import type { Merchant } from "./merchants";
import { PurchaseError } from "./purchase";

export type Claim = typeof schema.claims.$inferSelect;

const CLAIM_TTL_DAYS = 30;
const MAX_ATTEMPTS = 5;

export const emailHash = (email: string) => sha256Hex(email.trim().toLowerCase());
const codeHash = (claimId: string, code: string) => sha256Hex(`${claimId}:${code.trim()}`);

export const claimBlinkUrl = (id: string) =>
  `https://dial.to/?action=solana-action:${encodeURIComponent(appUrl(`/api/actions/claim/${id}`))}&cluster=${cluster().name}`;

export async function createClaim(args: { item: Item; merchant: Merchant; shopifyOrderId: string; email: string }) {
  if (!args.item.asset) throw new Error("item has no asset");
  const id = crypto.randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const [claim] = await db()
    .insert(schema.claims)
    .values({
      id,
      itemId: args.item.id,
      asset: args.item.asset,
      shopifyOrderId: args.shopifyOrderId,
      emailHash: emailHash(args.email),
      codeHash: codeHash(id, code),
      expiresAt: new Date(Date.now() + CLAIM_TTL_DAYS * 86_400_000),
    })
    .onConflictDoNothing()
    .returning();
  if (!claim) return null; // webhook retry: the claim already exists
  // Reserved for the claim, so agents can't sell it meanwhile.
  await db().update(schema.items).set({ status: "sold" }).where(eq(schema.items.id, args.item.id));
  await sendMail(
    args.email,
    `Claim the ownership NFT for ${args.item.title}`,
    [
      `Thanks for your order from ${args.merchant.name}.`,
      `Your ${args.item.title} comes with a certificate of ownership that proves it is genuine and yours.`,
      ``,
      `Your one-time code: ${code}`,
      `Register it to you here: ${appUrl(`/claim/${id}`)}`,
      `There's no app or wallet to set up; we keep the record safe for you.`,
      ``,
      `The certificate is an NFT on Solana. To claim it into your own wallet instead, use the same page or any Blink-enabled wallet: ${claimBlinkUrl(id)}`,
      ``,
      `The code expires in ${CLAIM_TTL_DAYS} days.`,
    ].join("\n"),
  );
  return claim;
}

export async function getClaim(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  return db().query.claims.findFirst({ where: eq(schema.claims.id, id) });
}

// Checks the one-time code; wrong codes count towards the limit.
export async function checkClaimCode(claimId: string, code: string) {
  const claim = await getClaim(claimId);
  if (!claim) throw new PurchaseError("Claim not found", 404);
  if (claim.txSig || claim.claimedAt) throw new PurchaseError("This NFT has already been claimed", 409);
  if (claim.expiresAt < new Date()) throw new PurchaseError("This claim has expired", 410);
  if (claim.attempts >= MAX_ATTEMPTS) throw new PurchaseError("Too many wrong codes; contact the store", 429);
  if (!safeEqual(codeHash(claim.id, code ?? ""), claim.codeHash)) {
    await db().update(schema.claims).set({ attempts: sql`${schema.claims.attempts} + 1` }).where(eq(schema.claims.id, claim.id));
    throw new PurchaseError("That code is not right", 403);
  }
  return claim;
}

// Single use: the claim binds to the first wallet that presents the right code. Returns the item and
// the asset, checked to still be in the store's vault and delegated to the settlement key.
export async function bindClaim(claim: Claim, claimer: PublicKey) {
  const [bound] = await db()
    .update(schema.claims)
    .set({ claimedBy: claimer.toBase58() })
    .where(and(eq(schema.claims.id, claim.id), isNull(schema.claims.txSig), or(isNull(schema.claims.claimedBy), eq(schema.claims.claimedBy, claimer.toBase58()))))
    .returning();
  if (!bound) throw new PurchaseError("This claim is bound to another wallet", 409);

  const item = await db().query.items.findFirst({ where: eq(schema.items.id, claim.itemId) });
  const merchant = item && (await db().query.merchants.findFirst({ where: eq(schema.merchants.id, item.merchantId) }));
  const asset = await getAssetInfo(claim.asset, { fresh: true });
  if (!item || !asset || !merchant || asset.owner !== merchant.vaultWallet) throw new PurchaseError("The NFT is no longer in the store's vault", 409);
  if (asset.transferDelegate !== settlementKey().publicKey.toBase58()) throw new PurchaseError("The NFT is not set up for claiming", 409);
  return { item, asset };
}

export async function prepareClaim(claimId: string, account: string, code: string) {
  let claimer: PublicKey;
  try {
    claimer = new PublicKey(account);
  } catch {
    throw new PurchaseError("account is not a valid Solana address");
  }
  const claim = await checkClaimCode(claimId, code);
  const { item, asset } = await bindClaim(claim, claimer);

  const ixs = claimInstructions({
    feePayer: feePayer().publicKey,
    settlement: settlementKey().publicKey,
    claimer,
    asset,
    memo: { t: "claim", c: claim.id, asset: claim.asset, h: sha256Hex(canonicalJson({ claim: claim.id, order: claim.shopifyOrderId, to: claimer.toBase58() })) },
  });
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  const tx = compile(ixs, feePayer().publicKey, blockhash);
  assertMatchesTemplate(tx, ixs, feePayer().publicKey);
  return { transaction: guardAndSign(tx, ixs, feePayer(), [settlementKey()]), message: `Claim ${item.title}` };
}

// Marks the claim done once the NFT is in the claimer's wallet.
export async function confirmClaim(claimId: string) {
  const claim = await getClaim(claimId);
  if (!claim || claim.txSig || !claim.claimedBy) return claim;
  const asset = await getAssetInfo(claim.asset, { fresh: true });
  if (asset?.owner !== claim.claimedBy) return claim;
  const [latest] = await connection().getSignaturesForAddress(new PublicKey(claim.asset), { limit: 1 }, "confirmed");
  const [row] = await db()
    .update(schema.claims)
    .set({ txSig: latest?.signature ?? "confirmed", claimedAt: new Date() })
    .where(and(eq(schema.claims.id, claim.id), isNull(schema.claims.txSig)))
    .returning();
  return row ?? (await getClaim(claimId));
}
