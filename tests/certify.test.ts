import { Keypair } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { closeDb, db, schema } from "@/db";
import type { Fingerprint } from "@/db/schema";
import { certifyCatalog, judgeVariant, mintUnitsForOrder, type CertifyDeps, type MintDeps } from "@/lib/market/certify";
import { emailHash } from "@/lib/market/claims";
import { holdingsFor } from "@/lib/market/holders";
import { createMerchant, type Merchant } from "@/lib/market/merchants";
import type { Catalog, CatalogProduct } from "@/lib/market/shopify";
import { checkGtin } from "@/lib/verify/barcode";
import type { StoreCheck } from "@/lib/verify/store";

afterAll(async () => {
  await closeDb();
});

describe("barcodes", () => {
  it("accepts GS1 GTINs in every length and normalises them to 14 digits", () => {
    expect(checkGtin("036000291452")).toEqual({ ok: true, gtin: "00036000291452" }); // UPC-A
    expect(checkGtin("4006381333931")).toEqual({ ok: true, gtin: "04006381333931" }); // EAN-13
    expect(checkGtin("9780306406157")).toMatchObject({ ok: true }); // ISBN
    expect(checkGtin("96385074")).toMatchObject({ ok: true }); // GTIN-8
    expect(checkGtin("1 0036000 29145 9")).toMatchObject({ ok: true }); // GTIN-14 with spaces
  });

  it("refuses missing, malformed, wrong-check-digit and in-store codes", () => {
    expect(checkGtin(null)).toMatchObject({ ok: false, reason: "no barcode" });
    expect(checkGtin("SKU-1234")).toMatchObject({ ok: false, reason: expect.stringMatching(/digits only/) });
    expect(checkGtin("12345")).toMatchObject({ ok: false, reason: expect.stringMatching(/5 digits/) });
    expect(checkGtin("036000291453")).toMatchObject({ ok: false, reason: expect.stringMatching(/check digit/) });
    expect(checkGtin("000000000000")).toMatchObject({ ok: false, reason: expect.stringMatching(/zeros/) });
    expect(checkGtin("2000000000008")).toMatchObject({ ok: false, reason: expect.stringMatching(/in-store/) }); // GTIN-13 prefix 20
    expect(checkGtin("400000000008")).toMatchObject({ ok: false, reason: expect.stringMatching(/in-store/) }); // UPC-A starting 4
  });
});

const store = (over: Partial<StoreCheck> = {}): StoreCheck =>
  ({ recommendation: "caution", evidence: [], reasons: [], domain_age_years: 5, partner: null, certified: null, brand: null, brand_own_store: false, replica: false, dropship: { level: "none", score: 0, signals: [], evidence: [] }, ...over }) as unknown as StoreCheck;

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "gid://shopify/Product/1",
  legacyId: "1",
  handle: "field-jacket",
  title: "Waxed field jacket",
  description: "Waxed cotton, made in our Cape Town workshop.",
  productType: "Outerwear",
  vendor: "Test Outfitters",
  url: null,
  images: ["https://cdn.example.com/jacket.jpg"],
  variants: [{ id: "11", title: "M", price: "180.00", barcode: "036000291452" }],
  ...over,
});

let n = 0;
const member = async (over: { verified?: boolean } = {}) =>
  createMerchant({ name: `Test Outfitters ${++n}`, domain: `outfitters-${n}-${Date.now()}.example`, shopifyShop: `outfitters-${n}-${Date.now()}.myshopify.com`, domainVerified: over.verified ?? true });

describe("certification rules", () => {
  it("certifies a member's product with a GS1 barcode, photos and clean checks", async () => {
    const m = await member();
    const p = product();
    const j = judgeVariant({ merchant: m, product: p, variant: p.variants[0], store: store(), sharedWith: null });
    expect(j).toMatchObject({ status: "certified", gtin: "00036000291452", reasons: [] });
    expect(j.evidence.map((e) => e.id)).toEqual(["MEMBER", "BARCODE", "UNIQUE", "PHOTOS", "PRICE", "TEXT", "DROPSHIP", "STORE"]);
  });

  it("says what to fix when a product isn't eligible", async () => {
    const m = await member();
    const unverified = await member({ verified: false });
    const judge = (merchant: Merchant, p: CatalogProduct, s = store(), sharedWith: string | null = null) => judgeVariant({ merchant, product: p, variant: p.variants[0], store: s, sharedWith });

    expect(judge(m, product({ variants: [{ id: "1", title: "M", price: "180", barcode: null }] })).reasons).toEqual(["add a GS1 barcode (no barcode)"]);
    expect(judge(m, product(), store(), "Other jacket").reasons[0]).toMatch(/also on "Other jacket"/);
    expect(judge(m, product({ images: [] })).reasons).toEqual(["add at least one product photo"]);
    expect(judge(m, product({ description: "1:1 mirror quality" })).reasons[0]).toMatch(/replica wording/);
    expect(judge(m, product({ title: "Nike Air trainers" })).reasons[0]).toMatch(/Nike items need proof/);
    expect(judge(m, product(), store({ dropship: { level: "likely" } as StoreCheck["dropship"] })).reasons[0]).toMatch(/dropshipped/);
    expect(judge(m, product(), store({ recommendation: "avoid", reasons: ["listing uses replica wording"] })).status).toBe("not_eligible");
    expect(judge(unverified, product()).reasons[0]).toMatch(/isn't a verified member/);
  });
});

const fingerprint: Fingerprint = { photoSha256: ["ab".repeat(32)], marks: [], engine: "test", fallbackUsed: false } as unknown as Fingerprint;

function fakes(catalog: Catalog) {
  const calls = { anchor: 0, fingerprint: 0, checkStore: 0, mint: 0 };
  const owners: string[] = [];
  const sig = () => Keypair.generate().publicKey.toBase58() + Keypair.generate().publicKey.toBase58().slice(0, 20);
  const certify: CertifyDeps = {
    catalog: async () => catalog,
    checkStore: async () => (calls.checkStore++, store()),
    fingerprint: async () => (calls.fingerprint++, fingerprint),
    anchor: async () => (calls.anchor++, sig()),
  };
  const mint: MintDeps = {
    anchor: async () => (calls.anchor++, sig()),
    mint: (async (a: { owner: { toBase58(): string } }) => (calls.mint++, owners.push(a.owner.toBase58()), "minted")) as unknown as MintDeps["mint"],
    collection: async () => Keypair.generate().publicKey.toBase58(),
  };
  return { calls, owners, certify, mint };
}

describe("certification agent", () => {
  it("judges the catalog, anchors certificates, and only re-checks what changed", async () => {
    const m = await member();
    const catalog: Catalog = {
      currency: "USD",
      refundPolicy: "https://example.com/policies/refund-policy",
      products: [
        product(),
        product({ id: "p2", legacyId: "2", title: "Canvas tote", variants: [{ id: "21", title: "Default Title", price: "60", barcode: null }] }),
        product({ id: "p3", legacyId: "3", title: "Belt", variants: [{ id: "31", title: "S", price: "40", barcode: "4006381333931" }, { id: "32", title: "L", price: "40", barcode: "4006381333931" }] }),
      ],
    };
    const { calls, certify } = fakes(catalog);
    const r = await certifyCatalog(m, {}, certify);
    expect(r).toMatchObject({ certified: 1, not_eligible: 3, unchanged: 0, skipped: 0 });
    const byVariant = Object.fromEntries(r.certificates.map((c) => [c.shopifyVariantId, c]));
    expect(byVariant["11"]).toMatchObject({ status: "certified", gtin: "00036000291452", recordSig: expect.any(String) });
    expect(byVariant["21"].reasons).toEqual(["add a GS1 barcode (no barcode)"]);
    expect(byVariant["31"].reasons[0]).toMatch(/also on "Belt \(L\)"/);
    expect(calls).toMatchObject({ anchor: 1, fingerprint: 1, checkStore: 3 });

    // The anchored certificate record is stored in full and hashes to what was anchored.
    const rec = await db().query.records.findFirst({ where: eq(schema.records.sig, byVariant["11"].recordSig!) });
    expect(rec).toMatchObject({ kind: "certificate", hash: byVariant["11"].recordHash, payload: { schema: "vcx.certificate/1", product: { gtin: "00036000291452" } } });

    const again = await certifyCatalog(m, {}, certify);
    expect(again).toMatchObject({ certified: 0, not_eligible: 0, unchanged: 4 });
    expect(calls).toMatchObject({ anchor: 1, checkStore: 3 });

    // The vendor adds a barcode to the tote: only that variant is judged again.
    catalog.products[1].variants[0].barcode = "9780306406157";
    const fixed = await certifyCatalog(m, {}, certify);
    expect(fixed).toMatchObject({ certified: 1, unchanged: 3 });
    expect(calls).toMatchObject({ anchor: 2, checkStore: 4 });
  });

  it("mints a fresh NFT per unit sold straight into the buyer's held wallet, once", async () => {
    const m = await member();
    const catalog: Catalog = { currency: "USD", refundPolicy: null, products: [product(), product({ id: "p9", legacyId: "9", title: "Uncertified", variants: [{ id: "91", title: "", price: "10", barcode: null }] })] };
    const { calls, owners, certify, mint } = fakes(catalog);
    await certifyCatalog(m, {}, certify);
    const before = calls.anchor;

    const email = `buyer-${Date.now()}@example.com`;
    const order = { id: `ord-${Date.now()}`, email: email.toUpperCase(), line_items: [{ id: 1, variant_id: 11, quantity: 2 }, { id: 2, variant_id: 91, quantity: 1 }] };
    const minted = await mintUnitsForOrder(m, order, mint);
    expect(minted).toHaveLength(2);
    expect(calls.mint).toBe(2);
    expect(calls.anchor - before).toBe(2);

    // Both go to the one wallet held for the order email (matched however it's capitalised).
    const holder = await db().query.holders.findFirst({ where: eq(schema.holders.emailHash, emailHash(email)) });
    expect(holder).toBeTruthy();
    expect(owners).toEqual([holder!.wallet, holder!.wallet]);

    const units = await db().query.items.findMany({ where: eq(schema.items.merchantId, m.id) });
    expect(units.map((u) => u.serial).sort()).toEqual([1, 2]);
    for (const u of units) {
      expect(u).toMatchObject({ status: "sold", heldFor: holder!.id, certificateId: expect.any(String), asset: expect.any(String), originSig: expect.any(String) });
      const rec = await db().query.records.findFirst({ where: eq(schema.records.sig, u.originSig!) });
      expect(rec?.payload).toMatchObject({ schema: "vcx.unit/1", serial: u.serial, certificate: { gtin: "00036000291452" } });
    }
    const cert = await db().query.certificates.findFirst({ where: eq(schema.certificates.id, units[0].certificateId!) });
    expect(cert?.unitsMinted).toBe(2);
    expect((await holdingsFor(holder!)).map((h) => h.serial).sort()).toEqual([1, 2]);

    // One email for the order, with nothing to claim. A retried webhook mints and mails nothing.
    expect(await mintUnitsForOrder(m, order, mint)).toHaveLength(0);
    expect(calls.mint).toBe(2);
    const mail = await db().query.outbox.findMany({ where: eq(schema.outbox.to, order.email) });
    expect(mail).toHaveLength(1);
    expect(mail[0].body).toMatch(/Waxed field jacket \(M\), no\. 1/);
    expect(mail[0].body).not.toMatch(/code/i);
  });
});
