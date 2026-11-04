import { connection } from "next/server";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { db, schema } from "@/db";
import { errorResponse, jsonSafe } from "@/lib/http";
import { txtName, txtValue } from "@/lib/market/domain";
import { payoutWallet } from "@/lib/market/merchants";
import { currentMerchant } from "@/lib/session";

// The signed-in merchant's dashboard data.
export async function GET() {
  await connection();
  try {
    const m = await currentMerchant();
    if (!m) return Response.json({ merchant: null });
    // Units minted per sale of a certified product show under "Certified products", not here.
    const items = await db().query.items.findMany({ where: and(eq(schema.items.merchantId, m.id), isNull(schema.items.certificateId)), orderBy: desc(schema.items.createdAt) });
    const offers = items.length
      ? await db().query.offers.findMany({ where: eq(schema.offers.merchantId, m.id), columns: { id: true } })
      : [];
    const orders = offers.length
      ? await db().query.orders.findMany({ where: inArray(schema.orders.offerId, offers.map((o) => o.id)), orderBy: desc(schema.orders.createdAt) })
      : [];
    return Response.json(
      jsonSafe({
        merchant: {
          id: m.id,
          name: m.name,
          domain: m.domain,
          domain_verified: Boolean(m.domainVerifiedAt),
          txt: m.domain ? { name: txtName(m.domain), value: txtValue(m) } : null,
          payout_wallet: payoutWallet(m),
          vault_wallet: m.vaultWallet,
          owner_wallet: m.ownerWallet,
          agent_pubkey: m.agentPubkey,
          collection: m.collectionAsset,
          shopify_shop: m.shopifyShop,
          categories: m.categories,
        },
        items: items.map((i) => ({ id: i.id, title: i.title, asset: i.asset, status: i.status, price_units: i.priceUsdc, photo: i.photos[0], origin_sig: i.originSig, marks: i.fingerprint?.marks.length ?? 0, created_at: i.createdAt })),
        orders: orders.filter((o) => o.status !== "pending" && o.status !== "failed"),
      }),
    );
  } catch (err) {
    return errorResponse(err);
  }
}
