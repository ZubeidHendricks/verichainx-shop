// Mints test USDC to the demo buyer. Usage: tsx demo/fund.mts <pubkey>
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { PublicKey } from "@solana/web3.js";

const { mintTestUsdc } = await import("@/lib/solana/usdc");
const { fromUsdc } = await import("@/lib/money");
await mintTestUsdc(new PublicKey(process.argv[2]), fromUsdc(1000));
