// Tops up devnet SOL for the keys that pay fees: the fee payer (fees, ATA rent) and the anchoring key
// (memo fees). Tries an airdrop first; the anchoring key then falls back to a transfer from the fee
// payer. The RPC faucet is often closed, so fund the fee payer at https://faucet.solana.com.
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

if ((process.env.SOLANA_CLUSTER ?? "devnet") !== "devnet") throw new Error("fund.mts is devnet only");

const rpc =
  process.env.SOLANA_RPC_URL ??
  (process.env.HELIUS_API_KEY
    ? `https://devnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
    : "https://api.devnet.solana.com");
const conn = new Connection(rpc, "confirmed");
const TARGET = 2 * LAMPORTS_PER_SOL;

const keypair = (name: string) => {
  const secret = process.env[name];
  if (!secret) throw new Error(`${name} missing; run npm run keys first`);
  return Keypair.fromSecretKey(bs58.decode(secret));
};
const feePayer = keypair("FEE_PAYER_SECRET");
const ANCHOR_TARGET = LAMPORTS_PER_SOL;

for (const name of ["FEE_PAYER_SECRET", "ANCHORING_SECRET"]) {
  const pubkey = keypair(name).publicKey;
  const balance = await conn.getBalance(pubkey);
  const label = name.replace("_SECRET", "").padEnd(10);
  if (balance >= TARGET) {
    console.log(label, pubkey.toBase58(), `${balance / LAMPORTS_PER_SOL} SOL (ok)`);
    continue;
  }
  try {
    const sig = await conn.requestAirdrop(pubkey, TARGET - balance);
    const bh = await conn.getLatestBlockhash();
    await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
    console.log(label, pubkey.toBase58(), `${(await conn.getBalance(pubkey)) / LAMPORTS_PER_SOL} SOL`);
  } catch (err) {
    const reason = (err as Error).message.split("\n")[0];
    if (name === "ANCHORING_SECRET" && balance < ANCHOR_TARGET) {
      const lamports = ANCHOR_TARGET - balance;
      if ((await conn.getBalance(feePayer.publicKey)) > lamports + LAMPORTS_PER_SOL) {
        const tx = new Transaction().add(
          SystemProgram.transfer({ fromPubkey: feePayer.publicKey, toPubkey: pubkey, lamports }),
        );
        await sendAndConfirmTransaction(conn, tx, [feePayer]);
        console.log(label, pubkey.toBase58(), `${(await conn.getBalance(pubkey)) / LAMPORTS_PER_SOL} SOL (from fee payer)`);
        continue;
      }
    }
    console.log(label, pubkey.toBase58(), `airdrop failed: ${reason}`);
    console.log(`           fund it at https://faucet.solana.com`);
  }
}
