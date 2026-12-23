import { errorResponse } from "@/lib/http";
import { identify, usage } from "@/lib/limits/quota";

// The asker's plan and what's left of each limit, e.g. for the app's "2 searches left" line.
export async function GET(req: Request) {
  try {
    return Response.json(await usage(await identify(req)), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
