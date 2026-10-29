import { connection } from "next/server";
import { errorResponse, HttpError } from "@/lib/http";
import { installUrl } from "@/lib/market/shopify";

// Starts the Shopify OAuth install (§11.3).
export async function GET(req: Request) {
  await connection();
  try {
    const shop = (new URL(req.url).searchParams.get("shop") ?? "").trim().toLowerCase();
    try {
      return Response.redirect(await installUrl(shop), 302);
    } catch (err) {
      throw new HttpError((err as Error).message);
    }
  } catch (err) {
    return errorResponse(err);
  }
}
