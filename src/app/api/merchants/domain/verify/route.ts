import { clientIp, errorResponse, HttpError, rateLimit } from "@/lib/http";
import { checkDomain, txtName, txtValue } from "@/lib/market/domain";
import { currentMerchant } from "@/lib/session";

// DNS TXT check (§13).
export async function POST(req: Request) {
  try {
    rateLimit(`dns:${clientIp(req)}`, 10);
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    if (!m.domain) throw new HttpError("Set a domain first");
    const r = await checkDomain(m);
    return Response.json(r.ok ? { verified: true } : { verified: false, expected: { name: txtName(m.domain), value: txtValue(m) }, found: r.found.slice(0, 5) });
  } catch (err) {
    return errorResponse(err);
  }
}
