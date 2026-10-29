import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { parseAccount, signEnvelope, solanaAccount, verifySolanaEnvelope } from "@/lib/agent/envelope";

const chain = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

function signed(ttl = 900) {
  const kp = Keypair.generate();
  const e = signEnvelope({ type: "offer", from: solanaAccount(chain, kp.publicKey.toBase58()), body: { title: "Tote", price: "349.00" }, ttlSeconds: ttl }, kp.secretKey);
  return { kp, e };
}

describe("agent envelope (§10)", () => {
  it("verifies a fresh envelope and names the signer", () => {
    const { kp, e } = signed();
    expect(verifySolanaEnvelope(e)).toEqual({ ok: true, signer: kp.publicKey.toBase58() });
    expect(e.v).toBe("vcx-agent/1");
  });

  it("rejects any change to the signed body", () => {
    const { e } = signed();
    expect(verifySolanaEnvelope({ ...e, body: { title: "Tote", price: "1.00" } }).reason).toBe("signature does not match");
  });

  it("rejects a signature from another key", () => {
    const { e } = signed();
    const other = Keypair.generate();
    expect(verifySolanaEnvelope({ ...e, from: solanaAccount(chain, other.publicKey.toBase58()) }).ok).toBe(false);
  });

  it("reports expiry after checking the signature", () => {
    const { e } = signed(1);
    expect(verifySolanaEnvelope(e, new Date(Date.now() + 5000)).reason).toBe("expired");
  });

  it("is independent of key order", () => {
    const { e } = signed();
    const reordered = Object.fromEntries(Object.entries(e).reverse()) as typeof e;
    expect(verifySolanaEnvelope(reordered).ok).toBe(true);
  });

  it("parses CAIP-10 accounts", () => {
    expect(parseAccount(`${chain}:abc`)).toEqual({ namespace: "solana", chain, address: "abc" });
    expect(parseAccount("hedera:testnet:0.0.123")?.namespace).toBe("hedera");
    expect(parseAccount("nonsense")).toBeNull();
  });
});
