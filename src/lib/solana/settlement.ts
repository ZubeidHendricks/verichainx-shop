// Purchase and claim transactions (§7.4, §11.3) and the template guard the settlement key enforces
// before it signs anything (§15): the same programs in order, the same accounts and amounts as the
// signed offer, and no extra instructions.
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  type Keypair,
} from "@solana/web3.js";

import { memoText } from "../canonical";
import { USDC_DECIMALS } from "../money";
import type { AssetInfo } from "./assets";
import { transferInstruction } from "./assets";
import { connection } from "./connection";
import { memoInstruction } from "./memo";
import { ata } from "./usdc";

export type PurchaseTemplate = {
  feePayer: PublicKey;
  settlement: PublicKey;
  buyer: PublicKey; // pays the USDC and signs
  recipient?: PublicKey; // gets the NFT; defaults to the buyer (an agent's wallet can pay for its owner)
  seller: PublicKey;
  treasury: PublicKey;
  mint: PublicKey;
  asset: AssetInfo;
  price: bigint; // total paid by the buyer, base units
  fee: bigint; // part of price that goes to the treasury
  reference: PublicKey;
  memo: Record<string, unknown>;
  priorityMicroLamports?: number; // mainnet only
};

export function purchaseInstructions(t: PurchaseTemplate): TransactionInstruction[] {
  if (t.fee < 0n || t.fee >= t.price) throw new Error("fee must be below the price");
  const buyerAta = ata(t.buyer, t.mint);
  const sellerAta = ata(t.seller, t.mint);
  const ixs: TransactionInstruction[] = [];
  if (t.priorityMicroLamports) {
    ixs.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: t.priorityMicroLamports }));
  }
  ixs.push(createAssociatedTokenAccountIdempotentInstruction(t.feePayer, sellerAta, t.seller, t.mint));
  const pay = createTransferCheckedInstruction(buyerAta, t.mint, sellerAta, t.buyer, t.price - t.fee, USDC_DECIMALS);
  // Solana Pay finds the transaction by this read-only, non-signer key (§11.1).
  pay.keys.push({ pubkey: t.reference, isSigner: false, isWritable: false });
  ixs.push(pay);
  if (t.fee > 0n) {
    ixs.push(createTransferCheckedInstruction(buyerAta, t.mint, ata(t.treasury, t.mint), t.buyer, t.fee, USDC_DECIMALS));
  }
  ixs.push(transferInstruction({ asset: t.asset, authority: t.settlement, payer: t.feePayer, newOwner: t.recipient ?? t.buyer }));
  ixs.push(memoInstruction(memoText(t.memo)));
  return ixs;
}

export type ClaimTemplate = {
  feePayer: PublicKey;
  settlement: PublicKey;
  claimer: PublicKey;
  asset: AssetInfo;
  memo: Record<string, unknown>;
};

// The claimer signs the memo, which proves they control the wallet the NFT goes to.
export function claimInstructions(t: ClaimTemplate): TransactionInstruction[] {
  return [
    transferInstruction({ asset: t.asset, authority: t.settlement, payer: t.feePayer, newOwner: t.claimer }),
    memoInstruction(memoText(t.memo), t.claimer),
  ];
}

export function compile(ixs: TransactionInstruction[], payer: PublicKey, blockhash: string) {
  return new VersionedTransaction(
    new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(),
  );
}

const sameIx = (a: TransactionInstruction, b: TransactionInstruction) =>
  a.programId.equals(b.programId) &&
  Buffer.from(a.data).equals(Buffer.from(b.data)) &&
  a.keys.length === b.keys.length &&
  a.keys.every((k, i) => k.pubkey.equals(b.keys[i].pubkey) && k.isSigner === b.keys[i].isSigner && k.isWritable === b.keys[i].isWritable);

export class TemplateMismatch extends Error {}

// Decompiles the transaction and compares it, instruction by instruction, with the expected template.
export function assertMatchesTemplate(tx: VersionedTransaction, expected: TransactionInstruction[], payer: PublicKey) {
  if (tx.message.addressTableLookups.length) throw new TemplateMismatch("address lookup tables are not allowed");
  const msg = TransactionMessage.decompile(tx.message);
  if (!msg.payerKey.equals(payer)) throw new TemplateMismatch("unexpected fee payer");
  if (msg.instructions.length !== expected.length) {
    throw new TemplateMismatch(`expected ${expected.length} instructions, got ${msg.instructions.length}`);
  }
  // decompile() merges signer/writable flags per account across the message, so compare against the
  // expected instructions compiled the same way.
  const want = TransactionMessage.decompile(compile(expected, payer, msg.recentBlockhash).message);
  msg.instructions.forEach((ix, i) => {
    if (!sameIx(ix, want.instructions[i])) throw new TemplateMismatch(`instruction ${i} does not match the template`);
  });
}

// For transactions the service signs end to end (keys it holds for people without a wallet): the fee
// payer pays, the given keys sign, and it waits for confirmation.
export async function sendAsService(ixs: TransactionInstruction[], payer: Keypair, signers: Keypair[]) {
  const conn = connection();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = compile(ixs, payer.publicKey, blockhash);
  tx.sign([payer, ...signers]);
  const signature = await conn.sendTransaction(tx);
  const { value } = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  if (value.err) throw new Error(`transaction failed: ${JSON.stringify(value.err)}`);
  return signature;
}

// Guard, then sign with the service keys only. Returns base64 for the wallet to add its signature.
export function guardAndSign(tx: VersionedTransaction, expected: TransactionInstruction[], payer: Keypair, cosigners: Keypair[]) {
  assertMatchesTemplate(tx, expected, payer.publicKey);
  tx.sign([payer, ...cosigners]);
  return Buffer.from(tx.serialize()).toString("base64");
}
