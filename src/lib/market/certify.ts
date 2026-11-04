// The certification agent. Members don't mint anything themselves: when a Shopify store joins (and
// whenever a product changes) this goes through the catalog, judges every variant by fixed rules, and
// certifies the ones that pass. A certificate is anchored on Solana and tied to the variant's barcode.
// Each paid order of a certified variant then mints the buyer a fresh ownership NFT for that unit,
// linked to its certificate, straight into a wallet VeriChainX holds for the buyer: neither the store
// nor the shopper needs a wallet, SOL or USDC.
import { PublicKey } from "@solana/web3.js";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import { db, schema } from "@/db";
import type { Fingerprint } from "@/db/schema";
import { buildFingerprint } from "../ai/fingerprint";
import { normalize } from "../ai/images";
import { canonicalJson, sha256Hex } from "../canonical";
import { appUrl } from "../env";
import { sendMail } from "../mail";
import { formatUsdc, fromUsdc } from "../money";
import { mintItemAsset, newAssetSigner } from "../solana/assets";
import { anchorRecord } from "../solana/memo";
import { loadBytes, storeFile } from "../storage";
import { REPLICA_TERMS, type Evidence } from "../verify";
import { checkGtin } from "../verify/barcode";
import { brandIn, checkStore, type StoreCheck } from "../verify/store";
import { emailHash } from "./claims";
import { holderFor, type Holder } from "./holders";
import { ensureCollection, type Item } from "./items";
import { isVerifiedSeller, type Merchant, vaultKeypair } from "./merchants";
import type { StoreProduct } from "./shopify-catalog";
import { listCatalog, type Catalog, type CatalogProduct, type CatalogVariant } from "./shopify";

export type Certificate = typeof schema.certificates.$inferSelect;
export type Judgement = { status: "certified" | "not_eligible"; gtin: string | null; reasons: string[]; evidence: Evidence[] };

export const CERTIFICATE_SCHEMA = "vcx.certificate/1";
export const UNIT_SCHEMA = "vcx.unit/1";
const MAX_UNITS_PER_LINE = 20;

// The rules. Every one has to pass; the reasons say which didn't, in words the vendor can act on.
export function judgeVariant(a: { merchant: Merchant; product: CatalogProduct; variant: CatalogVariant; store: StoreCheck; sharedWith: string | null }): Judgement {
  const { merchant, product, variant, store } = a;
  const ev: Evidence[] = [];
  const reasons: string[] = [];
  const rule = (id: string, check: string, ok: boolean | null, text: string, reason?: string) => {
    ev.push({ id, check, ok, text });
    if (ok === false && reason) reasons.push(reason);
  };

  const member = isVerifiedSeller(merchant) && Boolean(merchant.shopifyShop);
  rule("MEMBER", "seller", member, member ? `VeriChainX member with a verified store (${merchant.domain})` : "Not a verified VeriChainX member", "the store isn't a verified member");

  const gtin = checkGtin(variant.barcode);
  rule("BARCODE", "product", gtin.ok, gtin.ok ? `Barcode ${variant.barcode} is a valid GS1 GTIN` : `Barcode: ${gtin.reason}`, gtin.ok ? undefined : `add a GS1 barcode (${gtin.reason})`);
  if (gtin.ok) {
    rule("UNIQUE", "product", !a.sharedWith, a.sharedWith ? `Barcode also used by "${a.sharedWith}" in this store` : "Barcode used by this variant only", `the barcode is also on "${a.sharedWith}"; each variant needs its own`);
  }

  rule("PHOTOS", "product", product.images.length > 0, product.images.length ? `${product.images.length} product photo${product.images.length === 1 ? "" : "s"}` : "No product photos", "add at least one product photo");
  const price = Number(variant.price);
  rule("PRICE", "product", price > 0, price > 0 ? `Priced at ${variant.price}` : "No price", "set a price");

  const text = `${product.title} ${variant.title} ${product.description}`;
  const replica = REPLICA_TERMS.map((re) => text.match(re)?.[0]).find(Boolean);
  rule("TEXT", "risk", !replica, replica ? `Listing uses replica wording ("${replica}")` : "No replica wording", `remove replica wording ("${replica}")`);

  // A widely copied brand from a store that isn't the brand's own can't be confirmed as authorised.
  const brand = brandIn(text);
  if (brand) {
    const own = (merchant.domain ?? "").replace(/[^a-z]/gi, "").toLowerCase().includes(brand.toLowerCase().replace(/[^a-z]/g, ""));
    rule("BRAND", "seller", own, own ? `${brand}'s own store` : `Names ${brand}, but this isn't ${brand}'s store; authorisation can't be confirmed`, `${brand} items need proof you're an authorised seller`);
  }

  const dropship = store.dropship.level;
  rule("DROPSHIP", "risk", dropship === "likely" ? false : dropship === "possible" ? null : true, dropship === "likely" ? "Looks dropshipped" : dropship === "possible" ? "Some dropship signs" : "No dropship signs", "it looks dropshipped; we only certify products the store controls");
  rule("STORE", "risk", store.recommendation !== "avoid", store.recommendation === "avoid" ? `Store check failed: ${store.reasons.join("; ")}` : "Store checks passed", "the store check failed");

  return { status: reasons.length ? "not_eligible" : "certified", gtin: gtin.ok ? gtin.gtin : null, reasons, evidence: ev };
}

// What a judgement depends on; an unchanged variant isn't judged again.
const inputHash = (p: CatalogProduct, v: CatalogVariant) =>
  sha256Hex(canonicalJson({ rules: 1, title: p.title, description: p.description, type: p.productType, images: p.images, variant: v }));

// The member's product as a store listing, for the store checks shoppers' agents also run.
function asStoreProduct(m: Merchant, c: Catalog, p: CatalogProduct): StoreProduct {
  const base = `https://${m.domain ?? m.shopifyShop}`;
  const v = p.variants[0];
  return {
    id: `store:${v?.id ?? p.legacyId}`,
    product_id: p.id,
    variant_id: v?.id ?? "",
    handle: p.handle,
    title: p.title,
    variant_title: null,
    description: p.description.slice(0, 500),
    options: [],
    specs: [],
    price_minor: Math.round(Number(v?.price ?? 0) * 100),
    currency: c.currency,
    list_price_minor: null,
    photo: p.images[0] ?? null,
    url: p.url ?? `${base}/products/${p.handle}`,
    checkout_url: `${base}/cart/${v?.id}:1`,
    store: { name: m.name, domain: m.shopifyShop ?? base, public_domain: m.domain ?? m.shopifyShop ?? "", url: base, refund_policy: c.refundPolicy, shipping_policy: null },
    rating: null,
  };
}

async function fingerprintFor(p: CatalogProduct, key: string): Promise<Fingerprint> {
  const images = await Promise.all(p.images.slice(0, 4).map(async (u) => normalize(await loadBytes(u))));
  return buildFingerprint({ storageKey: key, details: { title: p.title, description: p.description.slice(0, 1000), category: p.productType || "general" }, images });
}

export type CertifyDeps = {
  catalog?: (m: Merchant) => Promise<Catalog>;
  checkStore?: (p: StoreProduct) => Promise<StoreCheck>;
  fingerprint?: (p: CatalogProduct, key: string) => Promise<Fingerprint>;
  anchor?: (record: Record<string, unknown>) => Promise<string>;
};

export type CertifyResult = { certified: number; not_eligible: number; unchanged: number; skipped: number; certificates: Certificate[] };

export async function certifyCatalog(merchant: Merchant, opts: { force?: boolean } = {}, deps: CertifyDeps = {}): Promise<CertifyResult> {
  const catalog = await (deps.catalog ?? listCatalog)(merchant);
  const existing = new Map(
    (await db().query.certificates.findMany({ where: eq(schema.certificates.merchantId, merchant.id) })).map((c) => [c.shopifyVariantId, c]),
  );
  // Which variants carry each barcode, to catch one barcode on two products.
  const byGtin = new Map<string, string[]>();
  for (const p of catalog.products) {
    for (const v of p.variants) {
      const g = checkGtin(v.barcode);
      if (g.ok) byGtin.set(g.gtin, [...(byGtin.get(g.gtin) ?? []), `${p.title}${v.title && v.title !== "Default Title" ? ` (${v.title})` : ""}`]);
    }
  }

  const out: CertifyResult = { certified: 0, not_eligible: 0, unchanged: 0, skipped: 0, certificates: [] };
  for (const p of catalog.products) {
    const todo = p.variants.filter((v) => opts.force || existing.get(v.id)?.inputHash !== inputHash(p, v));
    out.unchanged += p.variants.length - todo.length;
    if (!todo.length) continue;
    const store = await (deps.checkStore ?? checkStore)(asStoreProduct(merchant, catalog, p)).catch(() => null);
    if (!store) {
      // Couldn't run the store checks (network); try again next time rather than record a verdict.
      out.skipped += todo.length;
      continue;
    }
    let fingerprint: Fingerprint | null = null;
    for (const v of todo) {
      const g = checkGtin(v.barcode);
      const label = `${p.title}${v.title && v.title !== "Default Title" ? ` (${v.title})` : ""}`;
      const sharedWith = g.ok ? (byGtin.get(g.gtin) ?? []).find((x) => x !== label) ?? null : null;
      const j = judgeVariant({ merchant, product: p, variant: v, store, sharedWith });
      const id = existing.get(v.id)?.id ?? randomUUID();
      const row = {
        id,
        merchantId: merchant.id,
        shopifyProductId: p.legacyId,
        shopifyVariantId: v.id,
        barcode: v.barcode,
        gtin: j.gtin,
        title: p.title,
        variantTitle: v.title && v.title !== "Default Title" ? v.title : null,
        description: p.description.slice(0, 1000),
        category: (p.productType || "general").toLowerCase(),
        priceUsdc: fromUsdc(Number(v.price) || 0),
        photos: p.images,
        status: j.status,
        reasons: j.reasons,
        evidence: j.evidence,
        inputHash: inputHash(p, v),
        fingerprint: null as Fingerprint | null,
        recordHash: null as string | null,
        recordSig: null as string | null,
        checkedAt: new Date(),
      };
      if (j.status === "certified") {
        fingerprint ??= await (deps.fingerprint ?? fingerprintFor)(p, `certificates/${merchant.id}/${p.legacyId}`);
        const record = {
          schema: CERTIFICATE_SCHEMA,
          certificate_id: id,
          issued_at: row.checkedAt.toISOString(),
          merchant: { id: merchant.id, name: merchant.name, domain: merchant.domain, vault: merchant.vaultWallet },
          product: { shopify_product_id: p.legacyId, shopify_variant_id: v.id, title: p.title, variant: row.variantTitle, gtin: j.gtin, category: row.category },
          photos_sha256: fingerprint.photoSha256,
          fingerprint: fingerprint.marks.map((m) => ({ id: m.id, name: m.name, photo: m.photo, crop_sha256: m.cropSha256 })),
          checks: j.evidence.map((e) => ({ id: e.id, ok: e.ok, text: e.text })),
        };
        const hash = sha256Hex(canonicalJson(record));
        const sig = await (deps.anchor ?? anchorRecord)({ t: "cert", id, h: hash, m: merchant.vaultWallet });
        await db().insert(schema.records).values({ sig, kind: "certificate", payload: record, hash }).onConflictDoNothing();
        Object.assign(row, { fingerprint, recordHash: hash, recordSig: sig });
      }
      const [saved] = await db()
        .insert(schema.certificates)
        .values(row)
        .onConflictDoUpdate({ target: [schema.certificates.merchantId, schema.certificates.shopifyVariantId], set: { ...row, id: undefined } })
        .returning();
      out[j.status === "certified" ? "certified" : "not_eligible"]++;
      out.certificates.push(saved);
    }
  }
  return out;
}

export type MintDeps = { anchor?: (record: Record<string, unknown>) => Promise<string>; mint?: typeof mintItemAsset; collection?: (m: Merchant) => Promise<string> };

// Mints one unit of a certified product into the member's vault, anchored and linked to its
// certificate, and makes it claimable by the settlement key. It is never listed for sale.
async function mintUnit(item: Item, cert: Certificate, merchant: Merchant, holder: Holder, deps: MintDeps): Promise<Item> {
  const signer = newAssetSigner();
  const asset = signer.publicKey.toString();
  const record = {
    schema: UNIT_SCHEMA,
    item_id: item.id,
    asset,
    issued_at: new Date().toISOString(),
    serial: item.serial,
    merchant: { id: merchant.id, name: merchant.name, domain: merchant.domain, vault: merchant.vaultWallet },
    certificate: { id: cert.id, gtin: cert.gtin, record_sig: cert.recordSig, record_hash: cert.recordHash },
    product: { title: cert.title, variant: cert.variantTitle, category: cert.category, price_units: cert.priceUsdc.toString() },
    photos_sha256: cert.fingerprint?.photoSha256 ?? [],
  };
  const hash = sha256Hex(canonicalJson(record));
  const originSig = await (deps.anchor ?? anchorRecord)({ t: "origin", asset, h: hash, m: merchant.vaultWallet });
  await db().insert(schema.records).values({ sig: originSig, kind: "origin", payload: record, hash });

  const name = `${cert.title}${cert.variantTitle ? ` ${cert.variantTitle}` : ""}`;
  const metadataUri = await storeFile(
    `items/${item.id}/metadata.json`,
    JSON.stringify({
      name,
      description: cert.description,
      image: cert.photos[0],
      external_url: appUrl(`/i/${asset}`),
      attributes: [
        { trait_type: "merchant", value: merchant.name },
        { trait_type: "gtin", value: cert.gtin },
        { trait_type: "serial", value: item.serial },
        { trait_type: "origin_price", value: formatUsdc(cert.priceUsdc) },
      ],
      properties: { files: cert.photos.map((uri) => ({ uri, type: "image/jpeg" })), category: "image" },
      origin_record: originSig,
      registration_hash: hash,
      certificate: cert.recordSig,
      merchant: merchant.domain ?? merchant.vaultWallet,
    }),
    "application/json",
  );
  const collection = await (deps.collection ?? ensureCollection)(merchant);
  await (deps.mint ?? mintItemAsset)({
    asset: signer,
    name: `${name} #${item.serial}`,
    uri: metadataUri,
    // Straight to the buyer: the wallet held for their order email, so there's nothing to claim.
    owner: new PublicKey(holder.wallet),
    collection,
    vault: vaultKeypair(merchant),
    attributes: {
      registration_hash: hash,
      origin_sig: originSig,
      merchant_domain: merchant.domain ?? "unverified",
      gtin: cert.gtin ?? "",
      certificate_sig: cert.recordSig ?? "",
      serial: String(item.serial),
    },
  });
  const [row] = await db()
    .update(schema.items)
    .set({ asset, registrationHash: hash, originSig, metadataUri, fingerprint: cert.fingerprint, status: "sold", heldFor: holder.id })
    .where(eq(schema.items.id, item.id))
    .returning();
  return row;
}

export type PaidLine = { id: number | string; variant_id: number | string | null; quantity?: number };

// orders/paid for a member: one new NFT per unit of each certified variant, minted straight into the
// wallet VeriChainX holds for the buyer, then one email listing what's now registered to them.
// Safe to repeat: each unit is keyed by order line and position, so a retried webhook mints nothing new.
export async function mintUnitsForOrder(merchant: Merchant, order: { id: number | string; email: string; line_items: PaidLine[] }, deps: MintDeps = {}) {
  const minted: Item[] = [];
  let holder: Holder | null = null;
  for (const li of order.line_items ?? []) {
    if (!li.variant_id) continue;
    const cert = await db().query.certificates.findFirst({
      where: and(eq(schema.certificates.merchantId, merchant.id), eq(schema.certificates.shopifyVariantId, String(li.variant_id)), eq(schema.certificates.status, "certified")),
    });
    if (!cert) continue;
    holder ??= await holderFor(emailHash(order.email));
    const qty = Math.min(Math.max(Number(li.quantity ?? 1), 1), MAX_UNITS_PER_LINE);
    for (let n = 0; n < qty; n++) {
      const unitRef = `${order.id}:${li.id}:${n}`;
      let item = await db().query.items.findFirst({ where: eq(schema.items.unitRef, unitRef) });
      if (!item) {
        const [{ serial }] = await db()
          .update(schema.certificates)
          .set({ unitsMinted: sql`${schema.certificates.unitsMinted} + 1` })
          .where(eq(schema.certificates.id, cert.id))
          .returning({ serial: schema.certificates.unitsMinted });
        [item] = await db()
          .insert(schema.items)
          .values({
            merchantId: merchant.id,
            certificateId: cert.id,
            serial,
            unitRef,
            title: cert.variantTitle ? `${cert.title} (${cert.variantTitle})` : cert.title,
            description: cert.description,
            category: cert.category,
            priceUsdc: cert.priceUsdc,
            photos: cert.photos,
            shopifyProductId: cert.shopifyProductId,
            status: "sold",
          })
          .onConflictDoNothing()
          .returning();
        item ??= (await db().query.items.findFirst({ where: eq(schema.items.unitRef, unitRef) }))!;
      }
      if (!item.originSig) minted.push(await mintUnit(item, cert, merchant, holder, deps));
    }
  }
  if (minted.length) {
    await sendMail(
      order.email,
      `Your ${merchant.name} order is registered to you`,
      [
        `Thanks for your order from ${merchant.name}.`,
        `VeriChainX checked ${minted.length === 1 ? "this product" : "these products"} and registered ${minted.length === 1 ? "it" : "each one"} to you as the owner:`,
        ``,
        ...minted.map((i) => `- ${i.title}, no. ${i.serial}: ${appUrl(`/i/${i.asset}`)}`),
        ``,
        `There's nothing you need to do. We keep the ownership records safe for you, and they prove the item is genuine if you ever resell it.`,
        `To see them, sign in with this email address at ${appUrl("/mine")}`,
        ``,
        `Each record is an NFT on Solana. If you use a crypto wallet, you can move yours there from the same page.`,
      ].join("\n"),
    );
  }
  return minted;
}

export async function certificatesFor(merchant: Merchant) {
  return db().query.certificates.findMany({ where: eq(schema.certificates.merchantId, merchant.id), orderBy: (c, { asc }) => [asc(c.title), asc(c.variantTitle)] });
}

// One run per member at a time: product webhooks arrive in bursts, and a second run would only find
// the variants the first is already judging.
const running = new Map<string, Promise<unknown>>();
export function certifyInBackground(merchant: Merchant) {
  if (!running.has(merchant.id)) {
    running.set(
      merchant.id,
      certifyCatalog(merchant)
        .then((r) => console.log(`[certify] ${merchant.name}: ${r.certified} certified, ${r.not_eligible} not eligible, ${r.unchanged} unchanged, ${r.skipped} skipped`))
        .catch((err) => console.error(`[certify] ${merchant.name} failed:`, err))
        .finally(() => running.delete(merchant.id)),
    );
  }
  return running.get(merchant.id)!;
}
