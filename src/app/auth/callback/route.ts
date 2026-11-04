import { after, connection } from "next/server";
import { appUrl } from "@/lib/env";
import { certifyInBackground } from "@/lib/market/certify";
import { completeInstall } from "@/lib/market/shopify";
import { setMerchantSession } from "@/lib/session";

// Shopify OAuth callback: HMAC (hex) and single-use state are checked in completeInstall.
export const maxDuration = 300;

export async function GET(req: Request) {
  await connection();
  try {
    const merchant = await completeInstall(new URL(req.url).searchParams);
    await setMerchantSession(merchant.id);
    // The certification agent goes through the new member's catalog straight away.
    after(() => certifyInBackground(merchant));
    return Response.redirect(appUrl("/merchant?installed=1"), 302);
  } catch (err) {
    console.warn("[shopify] install failed:", (err as Error).message);
    return Response.redirect(appUrl(`/partners?error=${encodeURIComponent((err as Error).message.slice(0, 120))}`), 302);
  }
}
