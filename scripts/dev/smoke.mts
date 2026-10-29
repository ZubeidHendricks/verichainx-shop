import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import sharp from "sharp";

const { createMerchant } = await import("@/lib/market/merchants");
const { registerItem } = await import("@/lib/market/items");
const { createOffer } = await import("@/lib/market/offers");
const { preparePurchase, confirmOrder } = await import("@/lib/market/purchase");
const { mintTestUsdc, usdcBalance } = await import("@/lib/solana/usdc");
const { connection } = await import("@/lib/solana/connection");
const { getAssetInfo } = await import("@/lib/solana/assets");
const { closeDb } = await import("@/db");

const svg = (c: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#f4efe6"/><rect x="180" y="260" width="440" height="360" rx="40" fill="${c}"/><path d="M290 260 Q400 120 510 260" stroke="#3b2a1a" stroke-width="22" fill="none"/><rect x="360" y="400" width="80" height="50" rx="8" fill="#d4af37"/><text x="400" y="560" font-size="34" text-anchor="middle" fill="#f4efe6" font-family="serif">ATELIER NOOR</text></svg>`);
const photo = await sharp(svg("#7a4a2a")).png().toBuffer();

const t0 = Date.now();
const m = await createMerchant({ name: "Smoke Atelier", domain: `smoke-${Date.now()}.test`, domainVerified: true, categories: ["bags"] });
const item = await registerItem({ merchant: m, title: "Smoke tote", description: "Test tote", category: "bags", priceUsdc: 12_000_000n, photos: [photo], list: true });
console.log("registered", item.asset, "marks", item.fingerprint?.marks.length, item.fingerprint?.engine, `${(Date.now() - t0) / 1000}s`);
const { offer } = await createOffer({ item, merchant: m, pitch: "test" });
const buyer = Keypair.generate();
await mintTestUsdc(buyer.publicKey, 50_000_000n);
const { transaction, order } = await preparePurchase(offer.id, buyer.publicKey.toBase58());
const tx = VersionedTransaction.deserialize(Buffer.from(transaction, "base64"));
tx.sign([buyer]);
const sig = await connection().sendTransaction(tx);
await connection().confirmTransaction(sig, "confirmed");
console.log("purchase", sig);
const done = await confirmOrder(order.id);
const info = await getAssetInfo(item.asset!, { fresh: true });
console.log("order", done?.status, "owner is buyer:", info?.owner === buyer.publicKey.toBase58(), "delegate after:", info?.transferDelegate);
console.log("buyer usdc", await usdcBalance(buyer.publicKey), "seller usdc", await usdcBalance(new (await import("@solana/web3.js")).PublicKey(offer.sellerWallet)));
await closeDb();
