import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { addressSchema, chooseStoreShipping, startStoreCheckout } from "@/lib/market/shopify-checkout";

const start = z.object({
  store_domain: z.string().max(253),
  variant_id: z.string().max(60),
  quantity: z.number().int().min(1).max(10).optional(),
  currency: z.string().length(3).optional(),
  email: z.string().trim().email().max(200),
  address: addressSchema,
  consent: z.object({ marketing: z.boolean().optional(), share_data: z.boolean().optional() }).optional(),
});
const choose = z.object({ store_domain: z.string().max(253), checkout_id: z.string().max(200), shipping_option_id: z.string().max(200) });

// The shop's "delivered price" step for Shopify store items: opens the checkout on the store with the
// shopper's address and returns the totals and the prefilled checkout link. The shopper pays there.
export async function POST(req: Request) {
  try {
    rateLimit(`store-checkout:${clientIp(req)}`, 10);
    return Response.json(await startStoreCheckout(start.parse(await req.json())));
  } catch (err) {
    return errorResponse(err);
  }
}

// Changes the shipping option on an open checkout.
export async function PATCH(req: Request) {
  try {
    rateLimit(`store-checkout:${clientIp(req)}`, 10);
    return Response.json(await chooseStoreShipping(choose.parse(await req.json())));
  } catch (err) {
    return errorResponse(err);
  }
}
