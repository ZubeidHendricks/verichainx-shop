// Creates the devnet test USDC mint (6 decimals, fee payer as mint authority) and the treasury's
// USDC account, then records USDC_MINT in .env.local. Safe to re-run.
import { createAssociatedTokenAccountIdempotent, createMint } from "@solana/spl-token";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "dotenv";
import { readFileSync, writeFileSync } from "node:fs";

config({ path: ".env.local", quiet: true });
if ((process.env.SOLANA_CLUSTER ?? "devnet") !== "devnet") throw new Error("setup-devnet is devnet only");

const conn = new Connection(process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const payer = Keypair.fromSecretKey(bs58.decode(process.env.FEE_PAYER_SECRET!));
const treasury = new PublicKey(process.env.TREASURY_PUBKEY!);

let mint = process.env.USDC_MINT ? new PublicKey(process.env.USDC_MINT) : null;
if (!mint || !(await conn.getAccountInfo(mint))) {
  mint = await createMint(conn, payer, payer.publicKey, null, 6, undefined, { commitment: "confirmed" });
  const env = readFileSync(".env.local", "utf8").replace(/^USDC_MINT=.*\n?/m, "");
  writeFileSync(".env.local", `${env.endsWith("\n") ? env : env + "\n"}USDC_MINT=${mint.toBase58()}\n`, { mode: 0o600 });
  console.log("created test USDC mint", mint.toBase58());
} else {
  console.log("test USDC mint", mint.toBase58());
}
const treasuryAta = await createAssociatedTokenAccountIdempotent(conn, payer, mint, treasury, { commitment: "confirmed" });
console.log("treasury USDC account", treasuryAta.toBase58());
