import { verifySolanaEnvelope, type Envelope } from "@/lib/agent/envelope";
import { errorResponse } from "@/lib/http";
import { merchantByAgentKey, serviceAgentPubkey } from "@/lib/market/merchants";

// Public verify endpoint for envelopes signed on this app's chain (§10).
export async function POST(req: Request) {
  try {
    const e = (await req.json()) as Envelope;
    const r = verifySolanaEnvelope(e);
    let registered = false;
    if (r.ok && r.signer) registered = r.signer === serviceAgentPubkey() || Boolean(await merchantByAgentKey(r.signer));
    return Response.json({ ok: r.ok, reason: r.reason, signer: r.signer, registered }, { headers: { "Access-Control-Allow-Origin": "*" } });
  } catch (err) {
    return errorResponse(err);
  }
}
