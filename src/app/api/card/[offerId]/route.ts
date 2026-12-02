import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { cardQuote, startCardPayment } from "@/lib/market/cards";

// Whether this offer can be paid by card, and for how much.
export async function GET(_req: Request, ctx: RouteContext<"/api/card/[offerId]">) {
  try {
    const { offerId } = await ctx.params;
    return Response.json(await cardQuote(offerId));
  } catch (err) {
    return errorResponse(err);
  }
}

// Starts a card payment: { email } -> the PaymentIntent client secret for Stripe's payment sheet.
// The order completes when Stripe's webhook confirms the charge, never on the app's word.
export async function POST(req: Request, ctx: RouteContext<"/api/card/[offerId]">) {
  try {
    rateLimit(`card:${clientIp(req)}`, 10);
    const { offerId } = await ctx.params;
    const { email } = (await req.json()) as { email?: unknown };
    return Response.json(await startCardPayment(offerId, email));
  } catch (err) {
    return errorResponse(err);
  }
}
