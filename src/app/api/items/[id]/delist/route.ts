import { errorResponse, HttpError, jsonSafe } from "@/lib/http";
import { delistItem, getItem } from "@/lib/market/items";
import { currentMerchant } from "@/lib/session";

// Revokes the transfer delegate (§13).
export async function POST(_req: Request, ctx: RouteContext<"/api/items/[id]/delist">) {
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    const item = await getItem((await ctx.params).id);
    if (!item || item.merchantId !== m.id) throw new HttpError("Item not found", 404);
    if (item.status === "sold") throw new HttpError("This item has been sold", 409);
    const updated = await delistItem(item, m);
    return Response.json(jsonSafe({ status: updated.status }));
  } catch (err) {
    return errorResponse(err);
  }
}
