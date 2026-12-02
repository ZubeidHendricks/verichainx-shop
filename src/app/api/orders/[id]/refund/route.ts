import { z } from "zod";

import { errorResponse, HttpError } from "@/lib/http";
import { refundCardOrder } from "@/lib/market/cards";
import { currentMerchant } from "@/lib/session";

// The maker refunds a card sale: the buyer's money back, the ownership record back to the maker.
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/refund">) {
  try {
    const merchant = await currentMerchant();
    if (!merchant) throw new HttpError("Sign in as the merchant", 401);
    const { id } = await ctx.params;
    const body = z.object({ returned: z.boolean().optional(), reason: z.string().trim().max(200).optional() }).parse(await req.json());
    return Response.json(await refundCardOrder(merchant.id, id, body));
  } catch (err) {
    return errorResponse(err);
  }
}
