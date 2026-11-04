import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { cluster } from "@/lib/env";
import { errorResponse } from "@/lib/http";
import { confirmClaim } from "@/lib/market/claims";

export async function GET(_req: Request, ctx: RouteContext<"/api/claims/[id]">) {
  try {
    const claim = await confirmClaim((await ctx.params).id);
    if (!claim) return Response.json({ error: "Claim not found" }, { status: 404 });
    const item = await db().query.items.findFirst({ where: eq(schema.items.id, claim.itemId) });
    return Response.json({
      id: claim.id,
      asset: claim.asset,
      item: item ? { title: item.title, photo: item.photos[0] } : null,
      claimed: Boolean(claim.txSig),
      claimed_by: claim.txSig ? claim.claimedBy : null,
      // Claimed without a wallet: VeriChainX holds it for the order email.
      held: Boolean(claim.txSig && item?.heldFor),
      expires_at: claim.expiresAt,
      explorer: claim.txSig && claim.txSig !== "confirmed" ? cluster().explorerTx(claim.txSig) : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
