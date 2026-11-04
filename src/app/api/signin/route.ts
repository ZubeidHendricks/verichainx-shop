import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { sendSignInLink } from "@/lib/market/holders";

const body = z.object({ email: z.string().trim().email().max(200), as: z.enum(["owner", "seller"]) });

// Emails a single-use sign-in link. The answer is the same whether or not we hold anything for the
// address, so this can't be used to find out who bought what.
export async function POST(req: Request) {
  try {
    const { email, as } = body.parse(await req.json());
    rateLimit(`signin:${clientIp(req)}`, 5, 10 * 60_000);
    rateLimit(`signin:${email.toLowerCase()}`, 3, 10 * 60_000);
    await sendSignInLink(email, as);
    return Response.json({ sent: true });
  } catch (err) {
    return errorResponse(err);
  }
}
