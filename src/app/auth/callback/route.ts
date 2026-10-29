import { connection } from "next/server";
import { appUrl } from "@/lib/env";
import { completeInstall } from "@/lib/market/shopify";
import { setMerchantSession } from "@/lib/session";

// Shopify OAuth callback: HMAC (hex) and single-use state are checked in completeInstall.
export async function GET(req: Request) {
  await connection();
  try {
    const merchant = await completeInstall(new URL(req.url).searchParams);
    await setMerchantSession(merchant.id);
    return Response.redirect(appUrl("/merchant?installed=1"), 302);
  } catch (err) {
    console.warn("[shopify] install failed:", (err as Error).message);
    return Response.redirect(appUrl(`/partners?error=${encodeURIComponent((err as Error).message.slice(0, 120))}`), 302);
  }
}
