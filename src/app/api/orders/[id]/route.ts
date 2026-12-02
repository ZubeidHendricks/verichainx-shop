import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { cluster } from "@/lib/env";
import { errorResponse, jsonSafe } from "@/lib/http";
import { confirmOrder } from "@/lib/market/purchase";

// Order status and events. Reading a pending order runs the indexer for it.
export async function GET(_req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  try {
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Order not found" }, { status: 404 });
    const order = await confirmOrder(id);
    if (!order) return Response.json({ error: "Order not found" }, { status: 404 });
    const offer = await db().query.offers.findFirst({ where: eq(schema.offers.id, order.offerId) });
    const item = offer && (await db().query.items.findFirst({ where: eq(schema.items.id, offer.itemId) }));
    // Internal references stay internal.
    const shown = { ...order, stripePaymentIntent: undefined, buyerEmailHash: undefined };
    return Response.json(
      jsonSafe({
        ...shown,
        events: order.events.map((e) => ({ ...e, url: e.sig ? cluster().explorerTx(e.sig) : null })),
        item: item ? { title: item.title, photo: item.photos[0], asset: order.asset } : null,
        explorer: order.txSig ? cluster().explorerTx(order.txSig) : null,
      }),
    );
  } catch (err) {
    return errorResponse(err);
  }
}
