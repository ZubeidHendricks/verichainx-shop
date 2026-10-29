// Other apps on the vcx-agent/1 network (§10): discovered through /.well-known/vcx-agent.json.
import { env } from "../env";
import type { Envelope, NeedBody } from "./envelope";

export type PeerInfo = {
  name: string;
  base: string;
  agent_endpoint: string;
  verify_endpoint?: string;
  chains: string[];
};

const cache = new Map<string, { at: number; info: PeerInfo | null }>();

export async function peerInfo(base: string): Promise<PeerInfo | null> {
  const hit = cache.get(base);
  if (hit && Date.now() - hit.at < 300_000) return hit.info;
  let info: PeerInfo | null = null;
  try {
    const res = await fetch(new URL("/.well-known/vcx-agent.json", base), { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const j = await res.json();
      if (j?.agent_endpoint) info = { name: j.name ?? base, base, agent_endpoint: j.agent_endpoint, verify_endpoint: j.verify_endpoint, chains: j.chains ?? [] };
    }
  } catch {}
  cache.set(base, { at: Date.now(), info });
  return info;
}

export const peerBases = () =>
  env()
    .VCX_PEERS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export async function askPeer(peer: PeerInfo, need: Envelope<NeedBody>): Promise<Envelope[]> {
  const res = await fetch(peer.agent_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(need),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`${peer.name}: ${res.status}`);
  const j = await res.json();
  return Array.isArray(j) ? j : (j.offers ?? j.envelopes ?? []);
}

// Asks the peer that speaks for a chain to verify one of its envelopes.
export async function verifyWithPeer(peer: PeerInfo, envelope: Envelope): Promise<{ ok: boolean; reason?: string }> {
  if (!peer.verify_endpoint) return { ok: false, reason: "peer has no verify endpoint" };
  try {
    const res = await fetch(peer.verify_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(envelope),
      signal: AbortSignal.timeout(5000),
    });
    const j = await res.json();
    return { ok: Boolean(j.ok), reason: j.reason };
  } catch (err) {
    return { ok: false, reason: (err as Error).message };
  }
}
