import { appUrl } from "@/lib/env";
import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { preparePurchase } from "@/lib/market/purchase";

// Solana Pay transaction request (§11.1).
export async function GET() {
  return Response.json({ label: "VeriChainX", icon: appUrl("/icon.png") });
}

export async function POST(req: Request, ctx: RouteContext<"/api/pay/[offerId]">) {
  try {
    rateLimit(`pay:${clientIp(req)}`, 20);
    const { offerId } = await ctx.params;
    const { account } = (await req.json()) as { account?: string };
    const { transaction, message, order } = await preparePurchase(offerId, account ?? "");
    return Response.json({ transaction, message, order_id: order.id, order_url: appUrl(`/orders/${order.id}`) });
  } catch (err) {
    return errorResponse(err);
  }
}
