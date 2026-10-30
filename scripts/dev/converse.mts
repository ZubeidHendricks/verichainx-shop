// Talks to the shopping agent from the terminal: tsx scripts/dev/converse.mts "black tracksuit" "under $100, size M" ...
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

const { shop } = await import("@/lib/agent/buyer");
const { closeDb } = await import("@/db");
const engine = (process.env.ENGINE as "llm" | "scripted") ?? "scripted";
let session: string | undefined;
for (const message of process.argv.slice(2)) {
  const t = Date.now();
  const r = await shop({ message, session_id: session, engine, country: process.env.COUNTRY });
  session = r.run_id;
  console.log(`\n> ${message}\n< ${r.answer}  [${r.engine}, ${((Date.now() - t) / 1000).toFixed(1)}s]`);
  if (r.question) console.log(`  options: ${r.question.options.join(" | ")}`);
  console.log(`  brief: ${JSON.stringify(r.brief)}`);
  for (const s of r.stores.slice(0, 5)) console.log(`  [${s.recommendation}] ${s.title}${s.variant_title ? ` (${s.variant_title})` : ""} · ${s.store.public_domain} · ${(s.price_minor / 100).toFixed(2)} ${s.currency} · ${s.reason}`);
  for (const o of r.offers.slice(0, 3)) console.log(`  [${o.recommendation}] ${o.offer.title} · ${o.offer.seller.name} · $${o.offer.price} · ${o.reason}`);
}
await closeDb();
