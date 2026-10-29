// Resale (§5.7): the owner lists from their own wallet by approving our settlement key as transfer
// delegate. The fee payer co-signs only that exact instruction set.
import { PublicKey } from "@solana/web3.js";
import { and, eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { feePayer, settlementKey } from "../env";
import { memoText } from "../canonical";
import { delegateInstructions, getAssetInfo } from "../solana/assets";
import { connection } from "../solana/connection";
import { memoInstruction } from "../solana/memo";
import { compile, guardAndSign } from "../solana/settlement";
import { originItem } from "./items";
import { createOffer } from "./offers";
import { PurchaseError } from "./purchase";

async function listingIxs(asset: string, owner: PublicKey, price: bigint | null) {
  const ixs = await delegateInstructions(asset, owner, price !== null);
  ixs.push(memoInstruction(memoText({ t: price !== null ? "list" : "delist", asset, p: price?.toString() ?? "0" }), owner));
  return ixs;
}

export async function prepareResaleListing(asset: string, account: string, price: bigint | null) {
  const owner = new PublicKey(account);
  const info = await getAssetInfo(asset, { fresh: true });
  if (!info) throw new PurchaseError("Asset not found", 404);
  if (info.owner !== owner.toBase58()) throw new PurchaseError("Only the NFT's owner can list it", 403);
  if (price !== null && price <= 0n) throw new PurchaseError("Price must be positive");
  const ixs = await listingIxs(asset, owner, price);
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  return { transaction: guardAndSign(compile(ixs, feePayer().publicKey, blockhash), ixs, feePayer(), []) };
}

// Records the listing once the delegate is on chain (or deactivates it after a delist).
export async function confirmResaleListing(asset: string, account: string, price: bigint | null) {
  const info = await getAssetInfo(asset, { fresh: true });
  if (!info || info.owner !== account) throw new PurchaseError("You don't hold this NFT", 403);
  await db().update(schema.resaleListings).set({ active: 0 }).where(eq(schema.resaleListings.asset, asset));
  if (price === null) return null;
  if (info.transferDelegate !== settlementKey().publicKey.toBase58()) throw new PurchaseError("Listing transaction hasn't landed yet", 409);
  const [row] = await db().insert(schema.resaleListings).values({ asset, sellerWallet: account, priceUsdc: price }).returning();
  return row;
}

export async function activeResale(asset: string) {
  return db().query.resaleListings.findFirst({ where: and(eq(schema.resaleListings.asset, asset), eq(schema.resaleListings.active, 1)) });
}

// A fresh signed resale offer for an active listing whose seller still holds the NFT.
export async function resaleOffer(listing: typeof schema.resaleListings.$inferSelect, re?: string, to?: string) {
  const info = await getAssetInfo(listing.asset);
  if (!info || info.owner !== listing.sellerWallet || info.transferDelegate !== settlementKey().publicKey.toBase58()) {
    await db().update(schema.resaleListings).set({ active: 0 }).where(eq(schema.resaleListings.id, listing.id));
    return null;
  }
  const item = await originItem(listing.asset);
  if (!item) return null;
  return createOffer({ item, merchant: null, sellerWallet: listing.sellerWallet, priceUsdc: listing.priceUsdc, pitch: "Resale by the current owner; the origin record travels with the NFT.", re, to });
}

export async function activeResales() {
  return db().query.resaleListings.findMany({ where: eq(schema.resaleListings.active, 1) });
}

// The network's resale desk answers needs with current owners' listings.
export async function resaleOffersFor(need: { text: string; budget?: number }, re?: string, to?: string) {
  const { relevance } = await import("../agent/merchant");
  const { fromUsdc } = await import("../money");
  const out = [];
  for (const listing of await activeResales()) {
    if (need.budget !== undefined && listing.priceUsdc > fromUsdc(need.budget)) continue;
    const item = await originItem(listing.asset);
    if (!item || relevance(need.text, item) <= 0) continue;
    const offer = await resaleOffer(listing, re, to);
    if (offer) out.push(offer.envelope);
  }
  return out;
}
