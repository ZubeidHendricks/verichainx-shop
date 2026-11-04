import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { keepClaim } from "@/lib/market/holders";
import { setHolderSession } from "@/lib/session";

// Claims with the emailed code but no wallet: VeriChainX keeps the NFT for the order email and signs
// the shopper in to see it.
export async function POST(req: Request, ctx: RouteContext<"/api/claims/[id]/keep">) {
  try {
    rateLimit(`claim:${clientIp(req)}`, 10);
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/, "six digits") }).parse(await req.json());
    const holder = await keepClaim((await ctx.params).id, code);
    await setHolderSession(holder.id);
    return Response.json({ kept: true, next: "/mine" });
  } catch (err) {
    return errorResponse(err);
  }
}
