import { clearMerchantSession } from "@/lib/session";

export async function POST() {
  await clearMerchantSession();
  return Response.json({ ok: true });
}
