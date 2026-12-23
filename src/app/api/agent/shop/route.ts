import { z } from "zod";

import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { shop, type ShopResult } from "@/lib/agent/buyer";
import { consume, identify } from "@/lib/limits/quota";
import { clientIp, errorResponse, jsonSafe, rateLimit } from "@/lib/http";

const body = z.object({
  message: z.string().trim().min(2).max(500),
  session_id: z.string().uuid().optional(),
  engine: z.enum(["llm", "scripted"]).optional(),
});

export const maxDuration = 300;

// §13: {message, session_id?} → the agent's question, or trace, offers and store results with checks.
export async function POST(req: Request) {
  try {
    rateLimit(`shop:${clientIp(req)}`, 10);
    const input = body.parse(await req.json());
    // Vercel's geolocation header; the agent confirms it before treating it as the shipping country.
    const country = req.headers.get("x-vercel-ip-country")?.toUpperCase() || undefined;
    // Each search counts against the asker's limit. Answering the agent's own question is part of the
    // same search, so it's free; any other message is a new search.
    const grant = (await answersQuestion(input.session_id)) ? null : await consume(await identify(req), "search");
    let result: ShopResult;
    try {
      result = await shop({ ...input, country });
    } catch (err) {
      await grant?.release();
      throw err;
    }
    // No model ran (the scripted agent, or buying from the last list): it cost nothing, so it isn't counted.
    if (!result.tokens.in && !result.tokens.out) await grant?.release();
    return Response.json(jsonSafe(result));
  } catch (err) {
    return errorResponse(err);
  }
}

async function answersQuestion(sessionId?: string) {
  if (!sessionId) return false;
  const prev = await db().query.agentRuns.findFirst({ where: eq(schema.agentRuns.id, sessionId), columns: { result: true } });
  return Boolean((prev?.result as Partial<ShopResult> | null)?.question);
}
