// The cross-app agent envelope (§10): canonical JSON signed with ed25519 for Solana accounts.
import bs58 from "bs58";
import { randomUUID } from "node:crypto";
import nacl from "tweetnacl";

import { canonicalJson } from "../canonical";

export const ENVELOPE_VERSION = "vcx-agent/1";

export type EnvelopeType = "need" | "offer" | "decline";

export type NeedBody = { text: string; budget?: number; currency?: string; category?: string };

export type OfferBody = {
  title: string;
  description: string;
  price: string; // decimal USDC, e.g. "349.00"
  price_units: string; // USDC base units
  currency: "USDC";
  asset: string;
  chain: string;
  kind: "primary" | "resale";
  item_id: string;
  offer_id: string;
  photos: string[];
  seller: { name: string; domain: string | null; wallet: string };
  origin_sig: string | null;
  pay_url: string;
  blink_url: string;
  item_url: string;
  pitch: string;
};

export type DeclineBody = { reason: string };

export type Envelope<B = unknown> = {
  v: typeof ENVELOPE_VERSION;
  type: EnvelopeType;
  id: string;
  from: string;
  to?: string;
  re?: string;
  created_at: string;
  expires_at: string;
  body: B;
  sig: string;
};

export function solanaAccount(chain: string, pubkey: string) {
  return `${chain}:${pubkey}`;
}

// CAIP-10: <namespace>:<reference>:<address>
export function parseAccount(account: string) {
  const parts = account.split(":");
  if (parts.length !== 3) return null;
  return { namespace: parts[0], chain: `${parts[0]}:${parts[1]}`, address: parts[2] };
}

export const signingBytes = (e: Omit<Envelope, "sig"> | Envelope) => {
  const rest: Partial<Envelope> = { ...e };
  delete rest.sig;
  return new TextEncoder().encode(canonicalJson(rest));
};

export function signEnvelope<B>(
  fields: { type: EnvelopeType; from: string; body: B; to?: string; re?: string; ttlSeconds: number; now?: Date },
  secretKey: Uint8Array,
): Envelope<B> {
  const now = fields.now ?? new Date();
  const unsigned = {
    v: ENVELOPE_VERSION,
    type: fields.type,
    id: randomUUID(),
    from: fields.from,
    ...(fields.to ? { to: fields.to } : {}),
    ...(fields.re ? { re: fields.re } : {}),
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + fields.ttlSeconds * 1000).toISOString(),
    body: fields.body,
  } as Omit<Envelope<B>, "sig">;
  const sig = bs58.encode(nacl.sign.detached(signingBytes(unsigned), secretKey));
  return { ...unsigned, sig };
}

export type EnvelopeCheck = { ok: boolean; reason?: string; signer?: string };

// Verifies a Solana-signed envelope locally. Other chains go to their app's verify endpoint (§10).
export function verifySolanaEnvelope(e: Envelope, now = new Date()): EnvelopeCheck {
  if (e?.v !== ENVELOPE_VERSION) return { ok: false, reason: "unknown envelope version" };
  const acct = parseAccount(e.from);
  if (!acct || acct.namespace !== "solana") return { ok: false, reason: "not a Solana account" };
  let pub: Uint8Array, sig: Uint8Array;
  try {
    pub = bs58.decode(acct.address);
    sig = bs58.decode(e.sig);
  } catch {
    return { ok: false, reason: "malformed key or signature" };
  }
  if (pub.length !== 32 || sig.length !== 64) return { ok: false, reason: "malformed key or signature" };
  if (!nacl.sign.detached.verify(signingBytes(e), sig, pub)) return { ok: false, reason: "signature does not match" };
  if (Date.parse(e.expires_at) < now.getTime()) return { ok: false, reason: "expired", signer: acct.address };
  return { ok: true, signer: acct.address };
}
