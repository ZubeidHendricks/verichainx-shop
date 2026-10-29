// Solana Actions / Blinks (§11.2) helpers.
import { ACTIONS_CORS_HEADERS } from "@solana/actions";
import type { ActionGetResponse } from "@solana/actions-spec";
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import type { Envelope, OfferBody } from "./agent/envelope";
import { appUrl, cluster } from "./env";
import { createOffer, currentOffer, type Offer } from "./market/offers";
import { originItem } from "./market/items";
import { activeResale, resaleOffer } from "./market/resale";
import { formatUsdc } from "./money";
import { verifyOffer } from "./verify";

export const actionHeaders = {
  ...ACTIONS_CORS_HEADERS,
  "X-Action-Version": "2.4",
  "X-Blockchain-Ids": cluster().caip2,
};

export const actionError = (message: string, status = 400) =>
  Response.json({ message }, { status, headers: actionHeaders });

const mark = (ok: boolean | null) => (ok ? "✓" : ok === false ? "✗" : "·");

// The verification summary shown in the Blink (§9: "shown in the UI and in the Blink description").
export async function offerAction(offer: Offer): Promise<ActionGetResponse> {
  const envelope = offer.envelope as Envelope<OfferBody>;
  const v = await verifyOffer(envelope, { photos: false });
  const lines = [
    `${mark(v.checks.seller.status === "pass")} ${v.checks.seller.summary}`,
    `${mark(v.checks.ownership.status === "pass")} ${v.checks.ownership.summary}`,
    `${mark(v.checks.origin.status === "pass" ? true : v.checks.origin.status === "fail" ? false : null)} ${v.checks.origin.summary}`,
    `Seller risk ${v.seller_risk}/100 · ${v.recommendation.toUpperCase()}`,
  ];
  const disabled = v.recommendation === "avoid" || v.recommendation === "excluded" || offer.expiresAt < new Date();
  return {
    type: "action",
    icon: envelope.body.photos[0] ?? appUrl("/icon.png"),
    title: `${envelope.body.title} · ${envelope.body.seller.name}`,
    description: `${lines.join("\n")}\n\nPay in USDC; the ownership NFT comes to your wallet in the same transaction.`,
    label: `Buy for ${formatUsdc(offer.priceUsdc)} USDC`,
    disabled,
    ...(disabled ? { error: { message: offer.expiresAt < new Date() ? "This offer expired" : v.reasons.join("; ") } } : {}),
    links: {
      actions: [{ type: "transaction", label: `Buy for ${formatUsdc(offer.priceUsdc)} USDC`, href: appUrl(`/api/actions/offer/${offer.id}`) }],
    },
  };
}

// The shareable item link: a fresh offer from the merchant or the current resale listing.
// Only the maker's own offers or the current owner's resale count; other merchants' listings that point
// at this asset are what the copy check exists to catch.
export async function offerForAsset(asset: string): Promise<Offer | null> {
  const item = await originItem(asset);
  const live = await currentOffer(asset);
  const resale = await activeResale(asset);
  const legit = (o: Offer) => (o.kind === "resale" ? o.sellerWallet === resale?.sellerWallet : o.merchantId === item?.merchantId);
  if (live && legit(live) && live.expiresAt.getTime() - Date.now() > 120_000) return live;
  if (resale) return (await resaleOffer(resale))?.offer ?? null;
  if (!item || item.status !== "listed") return null;
  const merchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.id, item.merchantId) });
  if (!merchant) return null;
  return (await createOffer({ item, merchant, pitch: "" })).offer;
}
