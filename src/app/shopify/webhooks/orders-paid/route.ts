import { env } from "@/lib/env";
import { handleOrderPaid, validShop, verifyWebhookHmac } from "@/lib/market/shopify";

// orders/paid webhook (§11.3). The HMAC (base64) is checked over the raw body before anything else.
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = env().SHOPIFY_API_SECRET;
  if (!secret || !verifyWebhookHmac(raw, req.headers.get("x-shopify-hmac-sha256"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const shop = req.headers.get("x-shopify-shop-domain") ?? "";
  if (!validShop(shop)) return new Response("Bad shop", { status: 400 });
  try {
    const claims = await handleOrderPaid(shop, JSON.parse(raw));
    return Response.json({ claims: claims.length });
  } catch (err) {
    console.error("[shopify] orders/paid:", err);
    return new Response("Error", { status: 500 });
  }
}
