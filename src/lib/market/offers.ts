import { and, desc, eq, gt } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import { db, schema } from "@/db";
import { signEnvelope, solanaAccount, type Envelope, type OfferBody } from "../agent/envelope";
import { appUrl, cluster, env } from "../env";
import { toUsdc } from "../money";
import type { Item } from "./items";
import { agentSecret, payoutWallet, serviceAgentKey, serviceAgentPubkey, type Merchant } from "./merchants";

export type Offer = typeof schema.offers.$inferSelect;

export const offerUrls = (offerId: string, asset: string) => ({
  pay_url: `solana:${appUrl(`/api/pay/${offerId}`)}`,
  blink_url: `https://dial.to/?action=solana-action:${encodeURIComponent(appUrl(`/api/actions/offer/${offerId}`))}&cluster=${cluster().name}`,
  item_url: appUrl(`/i/${asset}`),
});

// A signed offer (§8.2): price and asset come from the database, never from a model; the pitch is text.
export async function createOffer(args: {
  item: Item;
  merchant: Merchant | null;
  sellerWallet?: string;
  priceUsdc?: bigint;
  photos?: string[];
  pitch?: string;
  re?: string;
  to?: string;
}): Promise<{ offer: Offer; envelope: Envelope<OfferBody> }> {
  const { item, merchant } = args;
  if (!item.asset) throw new Error("item has no asset");
  const id = randomUUID();
  const price = args.priceUsdc ?? item.priceUsdc;
  const seller = args.sellerWallet ?? (merchant ? payoutWallet(merchant) : null);
  if (!seller) throw new Error("offer needs a seller wallet");
  const kind = merchant ? "primary" : "resale";
  const photos = args.photos ?? item.photos;
  const body: OfferBody = {
    title: item.title,
    description: item.description,
    price: toUsdc(price).toFixed(2),
    price_units: price.toString(),
    currency: "USDC",
    asset: item.asset,
    chain: cluster().caip2,
    kind,
    item_id: item.id,
    offer_id: id,
    photos,
    seller: { name: merchant?.name ?? "Private reseller", domain: merchant?.domain ?? null, wallet: seller },
    origin_sig: item.originSig,
    ...offerUrls(id, item.asset),
    pitch: args.pitch ?? "",
  };
  const [from, secret] = merchant
    ? [merchant.agentPubkey, agentSecret(merchant)]
    : [serviceAgentPubkey(), serviceAgentKey().secretKey];
  const envelope = signEnvelope(
    { type: "offer", from: solanaAccount(cluster().caip2, from), body, re: args.re, to: args.to, ttlSeconds: env().OFFER_TTL_SECONDS },
    secret,
  );
  const [offer] = await db()
    .insert(schema.offers)
    .values({
      id,
      itemId: item.id,
      merchantId: merchant?.id ?? null,
      kind,
      sellerWallet: seller,
      asset: item.asset,
      priceUsdc: price,
      photos,
      expiresAt: new Date(envelope.expires_at),
      envelope,
      sig: envelope.sig,
    })
    .returning();
  return { offer, envelope };
}

export async function getOffer(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  return db().query.offers.findFirst({ where: eq(schema.offers.id, id) });
}

// The newest unexpired offer for an asset, if any.
export async function currentOffer(asset: string) {
  return db().query.offers.findFirst({
    where: and(eq(schema.offers.asset, asset), gt(schema.offers.expiresAt, new Date())),
    orderBy: desc(schema.offers.createdAt),
  });
}
