// Registers one listed item and funds a buyer with test USDC for the UI purchase test.
// Usage: tsx e2e/seed.mts <buyer-pubkey>   Prints {"asset": "..."}.
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { PublicKey } from "@solana/web3.js";
import sharp from "sharp";

process.env.DATABASE_URL = "postgres://postgres@localhost:54329/vcx_test";
process.env.APP_URL = "http://localhost:3100";
for (const k of ["META_API_KEY", "GROQ_API_KEY", "AI_GATEWAY_API_KEY"]) delete process.env[k];

const { closeDb } = await import("@/db");
const { createMerchant } = await import("@/lib/market/merchants");
const { registerItem } = await import("@/lib/market/items");
const { mintTestUsdc } = await import("@/lib/solana/usdc");
const { fromUsdc } = await import("@/lib/money");

const run = Date.now().toString(36);
const merchant = await createMerchant({ name: "E2E Weavers", domain: `weavers-${run}.example`, domainVerified: true });
const photo = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#efe8dc"/><rect x="120" y="160" width="360" height="300" rx="24" fill="#2f6b4f"/></svg>`)).jpeg().toBuffer();
const item = await registerItem({ merchant, title: "Woven market basket", description: "Hand-woven basket", category: "home", priceUsdc: fromUsdc(20), photos: [photo], list: true });
await mintTestUsdc(new PublicKey(process.argv[2]), fromUsdc(50));
console.log(JSON.stringify({ asset: item.asset }));
await closeDb();
