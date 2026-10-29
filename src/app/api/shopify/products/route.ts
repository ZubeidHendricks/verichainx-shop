import { connection } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";

import { db, schema } from "@/db";
import { errorResponse, HttpError } from "@/lib/http";
import { listProducts } from "@/lib/market/shopify";
import { currentMerchant } from "@/lib/session";

// The partner store's products, marked with which are already registered at origin.
export async function GET() {
  await connection();
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    if (!m.shopifyShop) return Response.json({ products: [] });
    const registered = await db().query.items.findMany({ where: and(eq(schema.items.merchantId, m.id), isNotNull(schema.items.shopifyProductId)), columns: { shopifyProductId: true, asset: true } });
    const byId = new Map(registered.map((r) => [r.shopifyProductId, r.asset]));
    const products = await listProducts(m);
    return Response.json({ products: products.map((p) => ({ ...p, asset: byId.get(p.legacyId) ?? null })) });
  } catch (err) {
    return errorResponse(err);
  }
}
