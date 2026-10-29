import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { errorResponse, HttpError, jsonSafe } from "@/lib/http";
import { advanceOrder } from "@/lib/market/purchase";
import { currentMerchant } from "@/lib/session";

// The merchant marks an order shipped or delivered; each step is anchored in a memo.
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/advance">) {
  try {
    const merchant = await currentMerchant();
    if (!merchant) throw new HttpError("Sign in as the merchant", 401);
    const { id } = await ctx.params;
    const { status, note } = z.object({ status: z.enum(["shipped", "delivered"]), note: z.string().max(200).optional() }).parse(await req.json());
    const order = await db().query.orders.findFirst({ where: eq(schema.orders.id, id) });
    const offer = order && (await db().query.offers.findFirst({ where: eq(schema.offers.id, order.offerId) }));
    if (!offer || offer.merchantId !== merchant.id) throw new HttpError("Order not found", 404);
    return Response.json(jsonSafe(await advanceOrder(id, status, note)));
  } catch (err) {
    return errorResponse(err);
  }
}
