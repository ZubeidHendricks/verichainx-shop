// Custody for people who don't use crypto. Each shopper gets a wallet that VeriChainX holds for them,
// keyed by the hash of their order email: their ownership NFTs go there, the fee payer covers every
// transaction, and they see their items by signing in with an emailed link. Anyone who has a wallet of
// their own can move an item out to it, after which VeriChainX no longer holds it.
import { Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { db, schema } from "@/db";
import { canonicalJson, memoText, sha256Hex } from "../canonical";
import { decryptSecret, encryptSecret } from "../crypto";
import { appUrl, feePayer, settlementKey } from "../env";
import { HttpError } from "../http";
import { sendMail } from "../mail";
import { consumeNonce, issueNonce } from "../session";
import { getAssetInfo, transferInstruction, type AssetInfo } from "../solana/assets";
import { memoInstruction } from "../solana/memo";
import { claimInstructions, sendAsService } from "../solana/settlement";
import { bindClaim, checkClaimCode, emailHash } from "./claims";
import { createMerchant } from "./merchants";

export type Holder = typeof schema.holders.$inferSelect;

export async function holderFor(hash: string): Promise<Holder> {
  const existing = await db().query.holders.findFirst({ where: eq(schema.holders.emailHash, hash) });
  if (existing) return existing;
  const kp = Keypair.generate();
  await db()
    .insert(schema.holders)
    .values({ emailHash: hash, wallet: kp.publicKey.toBase58(), secretEnc: encryptSecret(kp.secretKey) })
    .onConflictDoNothing();
  return (await db().query.holders.findFirst({ where: eq(schema.holders.emailHash, hash) }))!;
}

export const holderKeypair = (h: Holder) => Keypair.fromSecretKey(decryptSecret(h.secretEnc));

export const isHeldWallet = async (wallet: string) => Boolean(await db().query.holders.findFirst({ where: eq(schema.holders.wallet, wallet), columns: { id: true } }));

// Email sign-in, for shoppers ("owner") and for sellers without a wallet ("seller").

export type SignInAs = "owner" | "seller";
const LINK_TTL_SECONDS = 15 * 60;

// Mails a single-use sign-in link. A shopper we hold nothing for gets no mail, but the caller says the
// same thing either way, so the form doesn't reveal who has bought what.
export async function sendSignInLink(email: string, as: SignInAs) {
  const e = emailHash(email);
  if (as === "owner" && !(await db().query.holders.findFirst({ where: eq(schema.holders.emailHash, e), columns: { id: true } }))) return false;
  const token = await issueNonce("email-signin", { e, as }, LINK_TTL_SECONDS);
  const link = appUrl(`/signin?t=${token}`);
  await sendMail(
    email,
    as === "owner" ? "Sign in to see your items" : "Sign in to VeriChainX",
    [
      as === "owner" ? "Use this link to see the items registered to you:" : "Use this link to sign in to your seller account:",
      link,
      "",
      "It works once and expires in 15 minutes. If you didn't ask for it, ignore this email.",
    ].join("\n"),
  );
  return true;
}

export async function finishSignIn(token: string) {
  const row = await consumeNonce(token, "email-signin");
  if (!row) throw new HttpError("This sign-in link has expired or was already used. Ask for a new one.", 401);
  const { e, as } = row.data as { e: string; as: SignInAs };
  if (as === "owner") return { as, holder: await holderFor(e) } as const;
  let merchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.ownerEmailHash, e) });
  merchant ??= await createMerchant({ name: "New merchant", ownerEmailHash: e });
  return { as, merchant } as const;
}

export async function holdingsFor(holder: Holder) {
  const items = await db().query.items.findMany({ where: eq(schema.items.heldFor, holder.id), orderBy: desc(schema.items.createdAt) });
  const merchantIds = [...new Set(items.map((i) => i.merchantId))];
  const merchants = merchantIds.length ? await db().query.merchants.findMany({ where: inArray(schema.merchants.id, merchantIds) }) : [];
  const byId = new Map(merchants.map((m) => [m.id, m]));
  return items.map((i) => ({
    id: i.id,
    title: i.title,
    photo: i.photos[0] ?? null,
    asset: i.asset,
    serial: i.serial,
    certified: Boolean(i.certificateId),
    store: byId.get(i.merchantId)?.name ?? null,
    store_domain: byId.get(i.merchantId)?.domain ?? null,
    registered_at: i.createdAt,
  }));
}

export type SendDeps = {
  asset?: (address: string) => Promise<AssetInfo | null>;
  send?: (ixs: TransactionInstruction[], signers: Keypair[]) => Promise<string>;
};
const fresh = (a: string) => getAssetInfo(a, { fresh: true });
const send = (ixs: TransactionInstruction[], signers: Keypair[]) => sendAsService(ixs, feePayer(), signers);

// Moves an item out of custody to the owner's own wallet. The held wallet signs as owner; the fee
// payer pays, so the owner needs no SOL.
export async function moveToWallet(holder: Holder, itemId: string, address: string, deps: SendDeps = {}) {
  let to: PublicKey;
  try {
    to = new PublicKey(address.trim());
  } catch {
    throw new HttpError("That isn't a Solana wallet address");
  }
  if (!PublicKey.isOnCurve(to.toBytes())) throw new HttpError("That address can't hold an NFT; use your wallet's own address");
  if (await isHeldWallet(to.toBase58())) throw new HttpError("That's a wallet VeriChainX holds; use one of your own");
  const item = await db().query.items.findFirst({ where: and(eq(schema.items.id, itemId), eq(schema.items.heldFor, holder.id)) });
  if (!item?.asset) throw new HttpError("We aren't holding that item for you", 404);
  const asset = await (deps.asset ?? fresh)(item.asset);
  if (!asset || asset.owner !== holder.wallet) throw new HttpError("That NFT isn't in the wallet we hold for you any more", 409);

  const kp = holderKeypair(holder);
  const ixs = [
    transferInstruction({ asset, authority: kp.publicKey, payer: feePayer().publicKey, newOwner: to }),
    memoInstruction(memoText({ t: "move", asset: item.asset, h: sha256Hex(canonicalJson({ item: item.id, to: to.toBase58() })) })),
  ];
  const sig = await (deps.send ?? send)(ixs, [kp]);
  await db().update(schema.items).set({ heldFor: null }).where(eq(schema.items.id, item.id));
  return { sig, to: to.toBase58() };
}

// The claim code, without a wallet: the NFT moves from the store's vault into the wallet held for the
// order email, and the claimer is signed in to see it.
export async function keepClaim(claimId: string, code: string, deps: SendDeps = {}) {
  const claim = await checkClaimCode(claimId, code);
  const holder = await holderFor(claim.emailHash);
  const kp = holderKeypair(holder);
  const { item, asset } = await bindClaim(claim, kp.publicKey);
  const ixs = claimInstructions({
    feePayer: feePayer().publicKey,
    settlement: settlementKey().publicKey,
    claimer: kp.publicKey,
    asset,
    memo: { t: "claim", c: claim.id, asset: claim.asset, h: sha256Hex(canonicalJson({ claim: claim.id, order: claim.shopifyOrderId, to: kp.publicKey.toBase58() })) },
  });
  const sig = await (deps.send ?? send)(ixs, [settlementKey(), kp]);
  await db().update(schema.claims).set({ txSig: sig, claimedAt: new Date() }).where(and(eq(schema.claims.id, claim.id), isNull(schema.claims.txSig)));
  await db().update(schema.items).set({ heldFor: holder.id }).where(eq(schema.items.id, item.id));
  return holder;
}
