import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { finishSignIn } from "@/lib/market/holders";
import { setHolderSession, setMerchantSession } from "@/lib/session";

// Redeems the emailed link. It's a POST from the /signin page rather than the link itself, so mail
// scanners that open links don't use it up.
export async function POST(req: Request) {
  try {
    rateLimit(`signin-finish:${clientIp(req)}`, 20);
    const { t } = z.object({ t: z.string().min(10).max(100) }).parse(await req.json());
    const r = await finishSignIn(t);
    if (r.as === "owner") {
      await setHolderSession(r.holder.id);
      return Response.json({ next: "/mine" });
    }
    await setMerchantSession(r.merchant.id);
    return Response.json({ next: "/merchant" });
  } catch (err) {
    return errorResponse(err);
  }
}
