import { errorResponse, HttpError, jsonSafe } from "@/lib/http";
import { getItem, listItem } from "@/lib/market/items";
import { createOffer } from "@/lib/market/offers";
import { currentMerchant } from "@/lib/session";

// Sets the transfer delegate to the settlement key and creates an offer (§13).
export async function POST(_req: Request, ctx: RouteContext<"/api/items/[id]/list">) {
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    const item = await getItem((await ctx.params).id);
    if (!item || item.merchantId !== m.id) throw new HttpError("Item not found", 404);
    if (item.status === "sold") throw new HttpError("This item has been sold", 409);
    const updated = await listItem(item, m);
    const { offer } = await createOffer({ item: updated, merchant: m, pitch: "" });
    return Response.json(jsonSafe({ status: updated.status, offer_id: offer.id }));
  } catch (err) {
    return errorResponse(err);
  }
}
