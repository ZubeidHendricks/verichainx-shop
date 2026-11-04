import { connection } from "next/server";

import { errorResponse, HttpError, jsonSafe, rateLimit } from "@/lib/http";
import { certificatesFor, certifyCatalog, type Certificate } from "@/lib/market/certify";
import { currentMerchant } from "@/lib/session";

export const maxDuration = 300;

const view = (c: Certificate) => ({
  id: c.id,
  title: c.title,
  variant: c.variantTitle,
  barcode: c.barcode,
  status: c.status,
  reasons: c.reasons,
  photo: c.photos[0] ?? null,
  units_minted: c.unitsMinted,
  record_sig: c.recordSig,
  checked_at: c.checkedAt,
});

async function member() {
  const m = await currentMerchant();
  if (!m) throw new HttpError("Sign in first", 401);
  if (!m.shopifyShop) throw new HttpError("Connect your Shopify store first", 400);
  return m;
}

// The certification agent's verdict on each of the member's product variants.
export async function GET() {
  await connection();
  try {
    const m = await member();
    return Response.json(jsonSafe({ certificates: (await certificatesFor(m)).map(view) }));
  } catch (err) {
    return errorResponse(err);
  }
}

// Runs the agent over the catalog now (it also runs on install and whenever a product changes).
export async function POST(req: Request) {
  await connection();
  try {
    const m = await member();
    rateLimit(`certify:${m.id}`, 3, 600_000);
    const { force } = (await req.json().catch(() => ({}))) as { force?: boolean };
    const r = await certifyCatalog(m, { force: Boolean(force) });
    return Response.json(jsonSafe({ certified: r.certified, not_eligible: r.not_eligible, unchanged: r.unchanged, skipped: r.skipped, certificates: (await certificatesFor(m)).map(view) }));
  } catch (err) {
    return errorResponse(err);
  }
}
