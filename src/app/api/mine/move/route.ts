import { z } from "zod";

import { clientIp, errorResponse, HttpError, rateLimit } from "@/lib/http";
import { moveToWallet } from "@/lib/market/holders";
import { currentHolder } from "@/lib/session";

// Moves one held item to the shopper's own wallet. VeriChainX pays the network fee.
export async function POST(req: Request) {
  try {
    rateLimit(`move:${clientIp(req)}`, 5);
    const holder = await currentHolder();
    if (!holder) throw new HttpError("Sign in first", 401);
    const { item_id, address } = z.object({ item_id: z.string().uuid(), address: z.string().max(60) }).parse(await req.json());
    return Response.json(await moveToWallet(holder, item_id, address));
  } catch (err) {
    return errorResponse(err);
  }
}
