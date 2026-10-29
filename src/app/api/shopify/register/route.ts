import { z } from "zod";

import { errorResponse, HttpError, jsonSafe } from "@/lib/http";
import { registerItem } from "@/lib/market/items";
import { listProducts } from "@/lib/market/shopify";
import { fromUsdc } from "@/lib/money";
import { currentMerchant } from "@/lib/session";
import { loadBytes } from "@/lib/storage";

export const maxDuration = 300;

// Register a Shopify product at origin from its own photos (§11.3). It is listed so the settlement key
// can move the NFT when the buyer claims it.
export async function POST(req: Request) {
  try {
    const m = await currentMerchant();
    if (!m?.shopifyShop) throw new HttpError("Install the Shopify app first", 401);
    const { product_id } = z.object({ product_id: z.string() }).parse(await req.json());
    const p = (await listProducts(m)).find((x) => x.legacyId === product_id || x.id === product_id);
    if (!p) throw new HttpError("Product not found", 404);
    if (!p.images.length) throw new HttpError("The product has no photos");
    const photos = await Promise.all(p.images.slice(0, 4).map((u) => loadBytes(u)));
    const item = await registerItem({
      merchant: m,
      title: p.title,
      description: p.description.slice(0, 1000),
      category: (p.productType || "general").toLowerCase(),
      priceUsdc: fromUsdc(Number(p.price) || 0.01),
      photos,
      shopifyProductId: p.legacyId,
      list: true,
    });
    return Response.json(jsonSafe({ id: item.id, asset: item.asset }));
  } catch (err) {
    return errorResponse(err);
  }
}
