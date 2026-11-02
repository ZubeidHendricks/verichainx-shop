import { errorResponse, jsonSafe } from "@/lib/http";
import { accountFor } from "@/lib/market/api-keys";
import { requireKey } from "@/lib/market/bearer";

// Free checks left, USDC balance, last 30 days of usage and top-ups. Credits any top-up that landed.
export async function GET(req: Request) {
  try {
    return Response.json(jsonSafe(await accountFor(await requireKey(req))));
  } catch (err) {
    return errorResponse(err);
  }
}
