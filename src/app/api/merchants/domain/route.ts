import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { errorResponse, HttpError } from "@/lib/http";
import { normalizeDomain, txtName, txtValue } from "@/lib/market/domain";
import { currentMerchant } from "@/lib/session";

// Sets the store domain to verify; changing it clears any earlier verification.
export async function POST(req: Request) {
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    const { domain } = z.object({ domain: z.string() }).parse(await req.json());
    let d: string;
    try {
      d = normalizeDomain(domain);
    } catch (err) {
      throw new HttpError((err as Error).message);
    }
    const taken = await db().query.merchants.findFirst({ where: and(eq(schema.merchants.domain, d), ne(schema.merchants.id, m.id)) });
    if (taken) throw new HttpError("Another merchant already uses that domain", 409);
    const [row] = await db()
      .update(schema.merchants)
      .set({ domain: d, domainVerifiedAt: m.domain === d ? m.domainVerifiedAt : null })
      .where(eq(schema.merchants.id, m.id))
      .returning();
    return Response.json({ domain: d, txt: { name: txtName(d), value: txtValue(row) } });
  } catch (err) {
    return errorResponse(err);
  }
}
