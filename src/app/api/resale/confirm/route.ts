import { z } from "zod";

import { errorResponse, jsonSafe } from "@/lib/http";
import { confirmResaleListing } from "@/lib/market/resale";
import { fromUsdc } from "@/lib/money";

export async function POST(req: Request) {
  try {
    const input = z.object({ asset: z.string(), account: z.string(), price: z.number().positive().max(1_000_000).nullable() }).parse(await req.json());
    const listing = await confirmResaleListing(input.asset, input.account, input.price === null ? null : fromUsdc(input.price));
    return Response.json(jsonSafe({ listing }));
  } catch (err) {
    return errorResponse(err);
  }
}
