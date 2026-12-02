// Prepares the atomic purchase (§7.4) for a signed offer, after every guard in the spec.
import { PublicKey, Keypair, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { and, eq, sql } from "drizzle-orm";
import nacl from "tweetnacl";

import { db, schema } from "@/db";
import type { OrderEvent } from "@/db/schema";
import { canonicalJson, sha256Hex } from "../canonical";
import { cluster, env, feePayer, settlementKey, treasury, usdcMint } from "../env";
import { feeFor, formatUsdc } from "../money";
import { getAssetInfo } from "../solana/assets";
import { connection } from "../solana/connection";
import { compile, guardAndSign, purchaseInstructions } from "../solana/settlement";
import { usdcBalance } from "../solana/usdc";
import { verifySolanaEnvelope, type Envelope, type OfferBody } from "../agent/envelope";
import { getOffer, type Offer } from "./offers";

export { HttpError as PurchaseError } from "../http";
import { HttpError as PurchaseError } from "../http";

export type Order = typeof schema.orders.$inferSelect;

export function parseAccount(account: unknown) {
  try {
    return new PublicKey(String(account));
  } catch {
    throw new PurchaseError("account is not a valid Solana address");
  }
}

export async function checkOfferPurchasable(offer: Offer, fetchAsset = (a: string) => getAssetInfo(a, { fresh: true })) {
  const envelope = offer.envelope as Envelope<OfferBody>;
  const check = verifySolanaEnvelope(envelope);
  if (!check.ok) throw new PurchaseError(check.reason === "expired" ? "This offer has expired. Ask for a fresh one." : `Offer envelope invalid: ${check.reason}`, 410);
  if (envelope.sig !== offer.sig || envelope.body.asset !== offer.asset || BigInt(envelope.body.price_units) !== offer.priceUsdc) {
    throw new PurchaseError("Offer does not match its signed envelope", 409);
  }
  if (envelope.body.seller.wallet !== offer.sellerWallet) throw new PurchaseError("Offer seller does not match its envelope", 409);
  const item = await db().query.items.findFirst({ where: eq(schema.items.id, offer.itemId) });
  if (!item) throw new PurchaseError("Item not found", 404);
  if (offer.kind === "primary" && item.status !== "listed") throw new PurchaseError("This item is not listed", 409);

  // Ownership is re-read right before signing (§15).
  const asset = await fetchAsset(offer.asset);
  if (!asset) throw new PurchaseError("Asset not found on chain", 404);
  const merchant = offer.merchantId
    ? await db().query.merchants.findFirst({ where: eq(schema.merchants.id, offer.merchantId) })
    : null;
  const expectedOwner = offer.kind === "primary" ? merchant?.vaultWallet : offer.sellerWallet;
  if (asset.owner !== expectedOwner) throw new PurchaseError("The NFT is not held by this seller", 409);
  if (asset.transferDelegate !== settlementKey().publicKey.toBase58()) {
    throw new PurchaseError("The item is not listed for settlement (transfer delegate missing)", 409);
  }
  return { asset, item, merchant };
}

export type PurchaseOptions = {
  recipient?: string; // wallet that gets the NFT when an agent's wallet pays for its owner
  maxPriceUsdc?: bigint; // the agent's spending cap for this purchase, base units
};

export async function preparePurchase(offerId: string, account: string, opts: PurchaseOptions = {}): Promise<{ transaction: string; message: string; order: Order }> {
  const offer = await getOffer(offerId);
  if (!offer) throw new PurchaseError("Offer not found", 404);
  const buyer = parseAccount(account);
  const recipient = opts.recipient ? parseAccount(opts.recipient) : buyer;
  if (buyer.toBase58() === offer.sellerWallet || recipient.toBase58() === offer.sellerWallet) throw new PurchaseError("You can't buy your own listing");
  if (opts.maxPriceUsdc !== undefined && offer.priceUsdc > opts.maxPriceUsdc) {
    throw new PurchaseError(`This costs ${formatUsdc(offer.priceUsdc)} USDC, over the ${formatUsdc(opts.maxPriceUsdc)} USDC limit`, 402);
  }
  const { asset, item } = await checkOfferPurchasable(offer);

  const balance = await usdcBalance(buyer);
  if (balance < offer.priceUsdc) {
    throw new PurchaseError(`Not enough USDC: this costs ${formatUsdc(offer.priceUsdc)} and the wallet holds ${formatUsdc(balance)}.`, 402);
  }

  const fee = feeFor(offer.priceUsdc, env().PROTOCOL_FEE_BPS);
  const reference = Keypair.generate().publicKey;
  const [order] = await db()
    .insert(schema.orders)
    .values({
      offerId: offer.id,
      // The order belongs to whoever gets the NFT; the confirm step checks it landed there.
      buyerWallet: recipient.toBase58(),
      sellerWallet: offer.sellerWallet,
      asset: offer.asset,
      amountUsdc: offer.priceUsdc,
      feeUsdc: fee,
      reference: reference.toBase58(),
      events: [{ s: "pending", at: new Date().toISOString(), ...(recipient.equals(buyer) ? {} : { payer: buyer.toBase58() }) }],
    })
    .returning();

  const event = { order: order.id, offer: offer.id, buyer: buyer.toBase58(), seller: offer.sellerWallet, price: offer.priceUsdc.toString(), fee: fee.toString() };
  const ixs: TransactionInstruction[] = purchaseInstructions({
    feePayer: feePayer().publicKey,
    settlement: settlementKey().publicKey,
    buyer,
    recipient,
    seller: new PublicKey(offer.sellerWallet),
    treasury: treasury(),
    mint: usdcMint(),
    asset,
    price: offer.priceUsdc,
    fee,
    reference,
    memo: { t: "order", o: order.id, asset: offer.asset, s: "paid", h: sha256Hex(canonicalJson(event)) },
    priorityMicroLamports: cluster().name === "mainnet" ? 50_000 : undefined,
  });
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  const transaction = guardAndSign(compile(ixs, feePayer().publicKey, blockhash), ixs, feePayer(), [settlementKey()]);
  return { transaction, message: `Buy ${item.title} for ${formatUsdc(offer.priceUsdc)} USDC`, order };
}

// Sends a purchase the buyer has signed, for agents without their own RPC. Only transactions our fee
// payer already signed are relayed, and that signature breaks if anything in the message changed.
export async function sendSignedPurchase(base64: string) {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  } catch {
    throw new PurchaseError("transaction is not a base64 Solana transaction");
  }
  const keys = tx.message.staticAccountKeys;
  const message = tx.message.serialize();
  if (!keys[0]?.equals(feePayer().publicKey) || !nacl.sign.detached.verify(message, tx.signatures[0], keys[0].toBytes())) {
    throw new PurchaseError("Not a VeriChainX purchase transaction", 400);
  }
  const unsigned = tx.signatures.findIndex((sig, i) => !nacl.sign.detached.verify(message, sig, keys[i].toBytes()));
  if (unsigned !== -1) throw new PurchaseError(`Missing or invalid signature for ${keys[unsigned].toBase58()}`, 400);
  try {
    return await connection().sendRawTransaction(tx.serialize(), { maxRetries: 3 });
  } catch (err) {
    throw new PurchaseError(`The network rejected the transaction: ${(err as Error).message.slice(0, 200)}`, 409);
  }
}

async function appendEvent(orderId: string, ev: OrderEvent, set: Partial<Order> = {}) {
  await db()
    .update(schema.orders)
    .set({ ...set, events: sql`${schema.orders.events} || ${JSON.stringify([ev])}::jsonb` })
    .where(eq(schema.orders.id, orderId));
}

// Indexer (§6.6, §11.1): finds the transaction by reference, checks it landed and the NFT moved, then
// marks the order paid. Idempotent; safe to call from polling.
export async function confirmOrder(orderId: string): Promise<Order | undefined> {
  const order = await db().query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  // Card orders are settled by the Stripe webhook (cards.ts), not by finding a Solana transaction.
  if (!order || order.status !== "pending" || order.payment === "card") return order;
  const sigs = await connection().getSignaturesForAddress(new PublicKey(order.reference), { limit: 5 }, "confirmed");
  const landed = sigs.find((s) => !s.err);
  if (!landed) {
    if (sigs.length) await appendEvent(order.id, { s: "failed", at: new Date().toISOString(), sig: sigs[0].signature }, { status: "failed" });
    return db().query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  }
  const asset = await getAssetInfo(order.asset, { fresh: true });
  if (asset?.owner !== order.buyerWallet) return order;
  const updated = await db()
    .update(schema.orders)
    .set({ status: "paid", txSig: landed.signature, events: sql`${schema.orders.events} || ${JSON.stringify([{ s: "paid", at: new Date().toISOString(), sig: landed.signature }])}::jsonb` })
    .where(and(eq(schema.orders.id, order.id), eq(schema.orders.status, "pending")))
    .returning();
  if (updated.length) {
    const offer = await getOffer(order.offerId);
    if (offer?.kind === "primary") {
      await db().update(schema.items).set({ status: "sold" }).where(eq(schema.items.id, offer.itemId));
    }
    await db().update(schema.resaleListings).set({ active: 0 }).where(eq(schema.resaleListings.asset, order.asset));
    // Any other pending order for the same asset can no longer settle.
    await db()
      .update(schema.orders)
      .set({ status: "failed" })
      .where(and(eq(schema.orders.asset, order.asset), eq(schema.orders.status, "pending")));
  }
  return db().query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
}

export async function advanceOrder(orderId: string, status: "shipped" | "delivered", note?: string) {
  const order = await db().query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  if (!order) throw new PurchaseError("Order not found", 404);
  const allowed = { shipped: "paid", delivered: "shipped" } as const;
  if (order.status !== allowed[status]) throw new PurchaseError(`Order is ${order.status}; can't mark it ${status}`, 409);
  const { anchorRecord } = await import("../solana/memo");
  const event = { order: order.id, s: status, at: new Date().toISOString(), note: note ?? null };
  const sig = await anchorRecord({ t: "order", o: order.id, asset: order.asset, s: status, h: sha256Hex(canonicalJson(event)) });
  await db().insert(schema.records).values({ sig, kind: `order:${status}`, payload: event, hash: sha256Hex(canonicalJson(event)) });
  await appendEvent(order.id, { s: status, at: event.at, sig, note }, { status });
  return db().query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
}
