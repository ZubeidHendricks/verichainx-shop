import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { prepareResaleListing } from "@/lib/market/resale";
import { fromUsdc } from "@/lib/money";

// The owner lists (price) or delists (price: null) an NFT from their own wallet (§5.7).
export async function POST(req: Request) {
  try {
    rateLimit(`resale:${clientIp(req)}`, 10);
    const input = z.object({ asset: z.string(), account: z.string(), price: z.number().positive().max(1_000_000).nullable() }).parse(await req.json());
    return Response.json(await prepareResaleListing(input.asset, input.account, input.price === null ? null : fromUsdc(input.price)));
  } catch (err) {
    return errorResponse(err);
  }
}
