import { clientIp, errorResponse, jsonSafe, rateLimit } from "@/lib/http";
import { verifyAsset } from "@/lib/verify/asset";

export async function GET(req: Request, ctx: RouteContext<"/api/verify/[asset]">) {
  try {
    rateLimit(`verify:${clientIp(req)}`, 30);
    const result = await verifyAsset((await ctx.params).asset);
    if (!result) return Response.json({ error: "Asset not found" }, { status: 404 });
    return Response.json(jsonSafe(result), { headers: { "Access-Control-Allow-Origin": "*" } });
  } catch (err) {
    return errorResponse(err);
  }
}
