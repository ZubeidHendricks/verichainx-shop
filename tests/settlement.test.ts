import { createTransferCheckedInstruction } from "@solana/spl-token";
import { Keypair, PublicKey, TransactionMessage, type TransactionInstruction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { USDC_DECIMALS } from "@/lib/money";
import type { AssetInfo } from "@/lib/solana/assets";
import { CORE_PROGRAM_ID, MEMO_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@/lib/solana/programs";
import { assertMatchesTemplate, claimInstructions, compile, guardAndSign, purchaseInstructions, TemplateMismatch } from "@/lib/solana/settlement";
import { ata } from "@/lib/solana/usdc";

const pk = () => Keypair.generate().publicKey;
const feePayer = Keypair.generate();
const settlement = Keypair.generate();
const mint = pk();
const blockhash = "11111111111111111111111111111111";

function template(over: Partial<Parameters<typeof purchaseInstructions>[0]> = {}) {
  const asset: AssetInfo = { address: pk().toBase58(), owner: pk().toBase58(), name: "x", uri: "", collection: pk().toBase58(), transferDelegate: settlement.publicKey.toBase58(), attributes: {} };
  return {
    feePayer: feePayer.publicKey,
    settlement: settlement.publicKey,
    buyer: pk(),
    seller: pk(),
    treasury: pk(),
    mint,
    asset,
    price: 349_000_000n,
    fee: 3_490_000n,
    reference: pk(),
    memo: { t: "order", o: "order-1", s: "paid" },
    ...over,
  };
}

const programs = (ixs: TransactionInstruction[]) => ixs.map((i) => i.programId.toBase58());

describe("purchase transaction (§7.4)", () => {
  it("has the template's instructions in order", () => {
    const ixs = purchaseInstructions(template());
    expect(programs(ixs)).toEqual([
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      TOKEN_PROGRAM_ID.toBase58(),
      TOKEN_PROGRAM_ID.toBase58(),
      CORE_PROGRAM_ID.toBase58(),
      MEMO_PROGRAM_ID.toBase58(),
    ]);
  });

  it("splits the price between seller and treasury and tags the reference", () => {
    const t = template();
    const [, pay, fee] = purchaseInstructions(t);
    expect(pay.data.readBigUInt64LE(1)).toBe(t.price - t.fee);
    expect(fee.data.readBigUInt64LE(1)).toBe(t.fee);
    expect(pay.keys[2].pubkey.equals(ata(t.seller, mint))).toBe(true);
    expect(fee.keys[2].pubkey.equals(ata(t.treasury, mint))).toBe(true);
    expect(pay.keys.at(-1)).toMatchObject({ pubkey: t.reference, isSigner: false, isWritable: false });
  });

  it("moves the NFT to the buyer with the settlement key as authority", () => {
    const t = template();
    const core = purchaseInstructions(t)[3];
    const keys = core.keys.map((k) => k.pubkey.toBase58());
    expect(keys).toContain(t.buyer.toBase58());
    expect(core.keys.find((k) => k.pubkey.equals(settlement.publicKey))?.isSigner).toBe(true);
  });

  it("needs exactly three signers: fee payer, buyer, settlement key", () => {
    const t = template();
    const tx = compile(purchaseInstructions(t), feePayer.publicKey, blockhash);
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    expect(new Set(signers)).toEqual(new Set([feePayer.publicKey, t.buyer, settlement.publicKey].map((k) => k.toBase58())));
  });

  it("an agent's wallet can pay while the NFT goes to its owner", () => {
    const owner = pk();
    const t = template({ recipient: owner });
    const core = purchaseInstructions(t)[3];
    const keys = core.keys.map((k) => k.pubkey.toBase58());
    expect(keys).toContain(owner.toBase58());
    expect(keys).not.toContain(t.buyer.toBase58());
    const tx = compile(purchaseInstructions(t), feePayer.publicKey, blockhash);
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    expect(signers).toContain(t.buyer.toBase58());
    expect(signers).not.toContain(owner.toBase58());
  });

  it("omits the fee leg when the fee is zero and refuses a fee at or above the price", () => {
    expect(purchaseInstructions(template({ fee: 0n }))).toHaveLength(4);
    expect(() => purchaseInstructions(template({ fee: 349_000_000n }))).toThrow();
  });
});

describe("settlement guard (§15)", () => {
  const t = template();
  const ixs = purchaseInstructions(t);

  it("signs a transaction that matches the template", () => {
    const b64 = guardAndSign(compile(ixs, feePayer.publicKey, blockhash), ixs, feePayer, [settlement]);
    expect(typeof b64).toBe("string");
  });

  it("refuses a changed amount", () => {
    const tampered = [...ixs];
    tampered[1] = createTransferCheckedInstruction(ata(t.buyer, mint), mint, ata(t.seller, mint), t.buyer, 1n, USDC_DECIMALS);
    tampered[1].keys.push({ pubkey: t.reference, isSigner: false, isWritable: false });
    expect(() => assertMatchesTemplate(compile(tampered, feePayer.publicKey, blockhash), ixs, feePayer.publicKey)).toThrow(TemplateMismatch);
  });

  it("refuses a different recipient", () => {
    const evil = purchaseInstructions({ ...t, seller: pk() });
    expect(() => assertMatchesTemplate(compile(evil, feePayer.publicKey, blockhash), ixs, feePayer.publicKey)).toThrow(TemplateMismatch);
  });

  it("refuses an extra instruction", () => {
    const extra = [...ixs, ixs[4]];
    expect(() => assertMatchesTemplate(compile(extra, feePayer.publicKey, blockhash), ixs, feePayer.publicKey)).toThrow(/instructions/);
  });

  it("refuses another fee payer", () => {
    expect(() => assertMatchesTemplate(compile(ixs, pk(), blockhash), ixs, feePayer.publicKey)).toThrow(/fee payer/);
  });

  it("refuses the NFT going to someone other than the buyer", () => {
    const other = purchaseInstructions({ ...t, buyer: pk() });
    const msg = TransactionMessage.decompile(compile(other, feePayer.publicKey, blockhash).message);
    expect(msg.instructions).toHaveLength(5);
    expect(() => assertMatchesTemplate(compile(other, feePayer.publicKey, blockhash), ixs, feePayer.publicKey)).toThrow(TemplateMismatch);
  });

  it("claim transaction needs the claimer's signature on the memo", () => {
    const claimer = pk();
    const c = claimInstructions({ feePayer: feePayer.publicKey, settlement: settlement.publicKey, claimer, asset: t.asset, memo: { t: "claim" } });
    expect(c[1].keys).toEqual([{ pubkey: claimer, isSigner: true, isWritable: false }]);
    expect(c[1].programId.equals(MEMO_PROGRAM_ID)).toBe(true);
  });

  it("uses no address lookup tables", () => {
    expect(compile(ixs, feePayer.publicKey, blockhash).message.addressTableLookups).toHaveLength(0);
    expect(new PublicKey(t.asset.address)).toBeTruthy();
  });
});
