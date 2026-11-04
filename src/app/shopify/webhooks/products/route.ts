import { after } from "next/server";
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { certifyInBackground } from "@/lib/market/certify";
import { validShop, verifyWebhookHmac } from "@/lib/market/shopify";

export const maxDuration = 300;

// products/create and products/update: the certification agent re-checks the member's catalog. Only
// variants whose details changed are judged again.
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = env().SHOPIFY_API_SECRET;
  if (!secret || !verifyWebhookHmac(raw, req.headers.get("x-shopify-hmac-sha256"), secret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const shop = req.headers.get("x-shopify-shop-domain") ?? "";
  if (!validShop(shop)) return new Response("Bad shop", { status: 400 });
  const merchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.shopifyShop, shop) });
  if (merchant) after(() => certifyInBackground(merchant));
  return Response.json({ ok: true });
}
