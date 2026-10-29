import { answerNeed, hostedMerchants } from "@/lib/agent/merchant";
import type { Envelope, NeedBody } from "@/lib/agent/envelope";
import { clientIp, errorResponse, HttpError, rateLimit } from "@/lib/http";
import { resaleOffersFor } from "@/lib/market/resale";

export const maxDuration = 60;

// Merchant agent endpoint (§8.2): a need envelope in, signed offer or decline envelopes out. Serves every
// hosted merchant, or one with ?merchant=<id>.
export async function POST(req: Request) {
  try {
    rateLimit(`offers:${clientIp(req)}`, 30);
    const need = (await req.json()) as Envelope<NeedBody>;
    if (need?.type !== "need" || typeof need.body?.text !== "string") throw new HttpError("Expected a vcx-agent/1 need envelope");
    const only = new URL(req.url).searchParams.get("merchant");
    const merchants = await hostedMerchants(only ? [only] : undefined);
    const replies = (await Promise.all(merchants.map((m) => answerNeed(m, need).catch(() => [])))).flat();
    if (!only) replies.push(...(await resaleOffersFor(need.body, need.id, need.from)));
    return Response.json(replies);
  } catch (err) {
    return errorResponse(err);
  }
}
