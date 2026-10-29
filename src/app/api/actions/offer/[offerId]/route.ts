import { actionError, actionHeaders, offerAction } from "@/lib/actions";
import { clientIp, rateLimit } from "@/lib/http";
import { getOffer } from "@/lib/market/offers";
import { preparePurchase } from "@/lib/market/purchase";

export async function OPTIONS() {
  return new Response(null, { headers: actionHeaders });
}

export async function GET(_req: Request, ctx: RouteContext<"/api/actions/offer/[offerId]">) {
  const offer = await getOffer((await ctx.params).offerId);
  if (!offer) return actionError("Offer not found", 404);
  return Response.json(await offerAction(offer), { headers: actionHeaders });
}

export async function POST(req: Request, ctx: RouteContext<"/api/actions/offer/[offerId]">) {
  try {
    rateLimit(`action:${clientIp(req)}`, 20);
    const { account } = (await req.json()) as { account?: string };
    const { transaction, message } = await preparePurchase((await ctx.params).offerId, account ?? "");
    return Response.json({ type: "transaction", transaction, message }, { headers: actionHeaders });
  } catch (err) {
    const status = (err as { status?: number }).status;
    return actionError(status && status < 500 ? (err as Error).message : "Could not prepare the transaction", status && status < 500 ? status : 500);
  }
}
