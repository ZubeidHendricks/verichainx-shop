import { z } from "zod";

import { shop } from "@/lib/agent/buyer";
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
    return Response.json(jsonSafe(await shop({ ...input, country })));
  } catch (err) {
    return errorResponse(err);
  }
}
