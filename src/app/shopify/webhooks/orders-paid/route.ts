import { after } from "next/server";
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { mintUnitsForOrder } from "@/lib/market/certify";
import { handleOrderPaid, orderEmail, validShop, verifyWebhookHmac, type PaidOrder } from "@/lib/market/shopify";

export const maxDuration = 300;

// orders/paid webhook (§11.3). The HMAC (base64) is checked over the raw body before anything else.
// Items registered by hand get their claim now; certified products get a new NFT minted per unit after
// the response, since minting takes longer than Shopify waits.
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = env().SHOPIFY_API_SECRET;
  if (!secret || !verifyWebhookHmac(raw, req.headers.get("x-shopify-hmac-sha256"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const shop = req.headers.get("x-shopify-shop-domain") ?? "";
  if (!validShop(shop)) return new Response("Bad shop", { status: 400 });
  try {
    const order = JSON.parse(raw) as PaidOrder;
    const claims = await handleOrderPaid(shop, order);
    const email = orderEmail(order);
    const merchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.shopifyShop, shop) });
    if (merchant && email) {
      after(() =>
        mintUnitsForOrder(merchant, { id: order.id, email, line_items: order.line_items.map((li) => ({ id: li.id ?? li.product_id ?? "line", variant_id: li.variant_id ?? null, quantity: li.quantity })) }).catch((err) =>
          console.error(`[certify] minting for order ${order.id} failed:`, err),
        ),
      );
    }
    return Response.json({ claims: claims.length });
  } catch (err) {
    console.error("[shopify] orders/paid:", err);
    return new Response("Error", { status: 500 });
  }
}
