// Item registration at origin (§5.2, §7.2, §7.3): photos → fingerprint → origin record anchored in a
// memo → Core asset minted to the merchant's vault, carrying registration_hash and origin_sig.
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import { db, schema } from "@/db";
import type { Fingerprint } from "@/db/schema";
import { buildFingerprint } from "../ai/fingerprint";
import { normalize, type Img } from "../ai/images";
import { canonicalJson, sha256Hex } from "../canonical";
import { appUrl } from "../env";
import { formatUsdc } from "../money";
import { createMerchantCollection, mintItemAsset, newAssetSigner, setTransferDelegate } from "../solana/assets";
import { anchorRecord } from "../solana/memo";
import { storeFile } from "../storage";
import { type Merchant, vaultKeypair } from "./merchants";

export type Item = typeof schema.items.$inferSelect;

export const REGISTRATION_SCHEMA = "vcx.registration/1";

export function registrationRecord(r: {
  itemId: string;
  asset: string;
  merchant: Merchant;
  title: string;
  description: string;
  category: string;
  priceUsdc: bigint;
  fingerprint: Fingerprint;
  issuedAt: string;
}) {
  return {
    schema: REGISTRATION_SCHEMA,
    item_id: r.itemId,
    asset: r.asset,
    issued_at: r.issuedAt,
    merchant: { id: r.merchant.id, name: r.merchant.name, domain: r.merchant.domain, vault: r.merchant.vaultWallet },
    product: { title: r.title, description: r.description, category: r.category, price_units: r.priceUsdc.toString() },
    photos_sha256: r.fingerprint.photoSha256,
    fingerprint: r.fingerprint.marks.map((m) => ({ id: m.id, name: m.name, photo: m.photo, box: m.box, crop_sha256: m.cropSha256 })),
    engine: r.fingerprint.engine,
    fallback_used: r.fingerprint.fallbackUsed,
  };
}

export const registrationHash = (record: unknown) => sha256Hex(canonicalJson(record));

export async function ensureCollection(m: Merchant): Promise<string> {
  if (m.collectionAsset) return m.collectionAsset;
  const uri = await storeFile(
    `merchants/${m.id}/collection.json`,
    JSON.stringify({ name: m.name, description: `Items registered at origin by ${m.name}.`, external_url: m.domain ? `https://${m.domain}` : appUrl("/") }),
    "application/json",
  );
  const collection = await createMerchantCollection(m.name, uri, vaultKeypair(m));
  await db().update(schema.merchants).set({ collectionAsset: collection }).where(eq(schema.merchants.id, m.id));
  m.collectionAsset = collection;
  return collection;
}

export async function registerItem(input: {
  merchant: Merchant;
  title: string;
  description: string;
  category: string;
  priceUsdc: bigint;
  photos: Buffer[];
  shopifyProductId?: string;
  list?: boolean;
}): Promise<Item> {
  const { merchant } = input;
  if (!input.photos.length) throw new Error("at least one photo is required");
  const itemId = randomUUID();
  const images: Img[] = await Promise.all(input.photos.slice(0, 4).map((p) => normalize(p)));
  const photoUrls = await Promise.all(
    images.map((img, i) => storeFile(`items/${itemId}/photo-${i}-${img.sha256.slice(0, 12)}.jpg`, img.jpeg, "image/jpeg")),
  );

  const fingerprint = await buildFingerprint({
    storageKey: `items/${itemId}`,
    details: { title: input.title, description: input.description, category: input.category },
    images,
  });

  const assetSigner = newAssetSigner();
  const asset = assetSigner.publicKey.toString();
  const record = registrationRecord({
    itemId, asset, merchant, title: input.title, description: input.description, category: input.category,
    priceUsdc: input.priceUsdc, fingerprint, issuedAt: new Date().toISOString(),
  });
  const hash = registrationHash(record);

  // The memo carries only the hash; the full record lives in Postgres and anyone can recompute it.
  const originSig = await anchorRecord({ t: "origin", asset, h: hash, m: merchant.vaultWallet });
  await db().insert(schema.records).values({ sig: originSig, kind: "origin", payload: record, hash });

  const metadataUri = await storeFile(
    `items/${itemId}/metadata.json`,
    JSON.stringify({
      name: input.title,
      description: input.description,
      image: photoUrls[0],
      external_url: appUrl(`/i/${asset}`),
      attributes: [
        { trait_type: "merchant", value: merchant.name },
        { trait_type: "category", value: input.category },
        { trait_type: "origin_price", value: formatUsdc(input.priceUsdc) },
      ],
      properties: { files: photoUrls.map((uri) => ({ uri, type: "image/jpeg" })), category: "image" },
      origin_record: originSig,
      registration_hash: hash,
      merchant: merchant.domain ?? merchant.vaultWallet,
    }),
    "application/json",
  );

  const collection = await ensureCollection(merchant);
  await mintItemAsset({
    asset: assetSigner,
    name: `${input.title} #${itemId.slice(0, 4)}`,
    uri: metadataUri,
    owner: vaultKeypair(merchant).publicKey,
    collection,
    vault: vaultKeypair(merchant),
    attributes: {
      registration_hash: hash,
      origin_sig: originSig,
      merchant_domain: merchant.domain ?? "unverified",
    },
  });

  const [item] = await db()
    .insert(schema.items)
    .values({
      id: itemId,
      merchantId: merchant.id,
      asset,
      title: input.title,
      description: input.description,
      category: input.category,
      priceUsdc: input.priceUsdc,
      photos: photoUrls,
      fingerprint,
      registrationHash: hash,
      originSig,
      metadataUri,
      shopifyProductId: input.shopifyProductId ?? null,
      status: "draft",
    })
    .returning();
  return input.list ? listItem(item, merchant) : item;
}

export async function listItem(item: Item, merchant: Merchant) {
  if (!item.asset) throw new Error("item has no asset");
  await setTransferDelegate(item.asset, vaultKeypair(merchant), true);
  const [row] = await db().update(schema.items).set({ status: "listed" }).where(eq(schema.items.id, item.id)).returning();
  return row;
}

export async function delistItem(item: Item, merchant: Merchant) {
  if (item.asset && item.status === "listed") await setTransferDelegate(item.asset, vaultKeypair(merchant), false);
  const [row] = await db().update(schema.items).set({ status: "delisted" }).where(eq(schema.items.id, item.id)).returning();
  return row;
}

export async function getItem(id: string) {
  return db().query.items.findFirst({ where: eq(schema.items.id, id) });
}

// The item as its maker registered it: the row whose origin_sig is anchored for this asset.
export async function originItem(asset: string) {
  const rows = await db().query.items.findMany({ where: eq(schema.items.asset, asset) });
  return rows.find((r) => r.originSig) ?? null;
}
