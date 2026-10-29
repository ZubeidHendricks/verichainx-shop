import {
  createAssociatedTokenAccountIdempotent,
  getAccount,
  getAssociatedTokenAddressSync,
  mintTo,
} from "@solana/spl-token";
import type { PublicKey } from "@solana/web3.js";

import { feePayer, usdcMint } from "../env";
import { connection } from "./connection";


export const ata = (owner: PublicKey, mint = usdcMint()) =>
  getAssociatedTokenAddressSync(mint, owner, true);

export async function usdcBalance(owner: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection(), ata(owner))).amount;
  } catch {
    return 0n;
  }
}

export async function ensureAta(owner: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection(), feePayer(), usdcMint(), owner, {
    commitment: "confirmed",
  }, undefined, undefined, true);
}

// Devnet test USDC: the fee payer is the mint authority of the mint `setup:devnet` creates.
export async function mintTestUsdc(owner: PublicKey, amount: bigint) {
  const account = await ensureAta(owner);
  return mintTo(connection(), feePayer(), usdcMint(), account, feePayer(), amount, [], {
    commitment: "confirmed",
  });
}

