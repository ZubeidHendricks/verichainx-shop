import {
  PublicKey,
  sendAndConfirmTransaction,
  Transaction,
  TransactionInstruction,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";

import { memoText, parseMemo } from "../canonical";
import { anchoringKey } from "../env";
import { connection } from "./connection";
import { MEMO_PROGRAM_ID } from "./programs";

export function memoInstruction(text: string, signer?: PublicKey) {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [],
    data: Buffer.from(text, "utf8"),
  });
}

// Anchors a compact record (§7.3) in a memo signed by the anchoring key. The signature is the record id.
export async function anchorRecord(record: Record<string, unknown>): Promise<string> {
  const key = anchoringKey();
  const tx = new Transaction().add(memoInstruction(memoText(record), key.publicKey));
  return sendAndConfirmTransaction(connection(), tx, [key], { commitment: "confirmed" });
}

export function memosIn(tx: ParsedTransactionWithMeta): string[] {
  const out: string[] = [];
  for (const ix of tx.transaction.message.instructions) {
    if (!ix.programId.equals(MEMO_PROGRAM_ID)) continue;
    if ("parsed" in ix && typeof ix.parsed === "string") out.push(ix.parsed);
  }
  return out;
}

export type AnchoredRecord = {
  record: Record<string, unknown>;
  signer: string;
  blockTime: number | null;
};

// Reads the vcx1 memo back from a signature, with who signed it and when.
export async function readRecord(sig: string): Promise<AnchoredRecord | null> {
  const tx = await connection().getParsedTransaction(sig, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx || tx.meta?.err) return null;
  for (const text of memosIn(tx)) {
    const record = parseMemo(text);
    if (record) {
      const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58() ?? "";
      return { record, signer, blockTime: tx.blockTime ?? null };
    }
  }
  return null;
}
