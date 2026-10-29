// Seeds the devnet demo network: verified makers with registered, listed items (photos from
// seed/photos), an unverified seller, and a copier listing a real item it doesn't hold. Idempotent.
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";

const { db, schema, closeDb } = await import("@/db");
const { createMerchant } = await import("@/lib/market/merchants");
const { registerItem } = await import("@/lib/market/items");
const { fromUsdc } = await import("@/lib/money");
const { COPIER, MERCHANTS } = await import("../seed/catalog");

async function merchantFor(m: { name: string; domain: string; verified: boolean; categories: string[] }) {
  const existing = await db().query.merchants.findFirst({ where: eq(schema.merchants.domain, m.domain) });
  return existing ?? createMerchant({ name: m.name, domain: m.domain, domainVerified: m.verified, categories: m.categories });
}

const registered = new Map<string, typeof schema.items.$inferSelect>();
for (const m of MERCHANTS) {
  const merchant = await merchantFor(m);
  for (const it of m.items) {
    let item = await db().query.items.findFirst({ where: and(eq(schema.items.merchantId, merchant.id), eq(schema.items.title, it.title)) });
    if (!item) {
      const t = Date.now();
      item = await registerItem({
        merchant,
        title: it.title,
        description: it.description,
        category: it.category,
        priceUsdc: fromUsdc(it.price),
        photos: it.photos.map((p) => readFileSync(`seed/photos/${p.file}`)),
        list: true,
      });
      console.log(`✓ ${m.name}: ${it.title} → ${item.asset} (${item.fingerprint?.marks.length} marks, ${((Date.now() - t) / 1000).toFixed(0)}s)`);
    } else {
      console.log(`· ${m.name}: ${it.title} already registered`);
    }
    registered.set(it.key, item);
  }
}

const original = registered.get(COPIER.copies)!;
const copier = await merchantFor(COPIER);
const copied = await db().query.items.findFirst({ where: eq(schema.items.merchantId, copier.id) });
if (!copied) {
  await db().insert(schema.items).values({
    merchantId: copier.id,
    asset: original.asset,
    title: COPIER.title,
    description: COPIER.description,
    category: original.category,
    priceUsdc: fromUsdc(COPIER.price),
    photos: original.photos,
    status: "listed",
  });
  console.log(`✓ ${COPIER.name}: copied listing of ${original.title} (${original.asset})`);
}
await closeDb();
