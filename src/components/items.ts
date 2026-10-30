// One shape for both kinds of result, so the grid can show makers and stores side by side.
import type { RankedOffer, StoreOffer } from "@/lib/agent/buyer";
import { formatPrice } from "@/lib/market/shopify-catalog";
import type { Recommendation } from "@/lib/verify";
import type { Scorecard } from "@/lib/verify/scorecard";

export type Item = {
  key: string;
  kind: "maker" | "store";
  title: string;
  variant: string | null;
  seller: string;
  domain: string | null;
  photo: string | null;
  price: string;
  was: string | null;
  label: Recommendation;
  reason: string;
  scorecard: Scorecard;
  rating: { value: number; count: number } | null;
  dropship: "likely" | "possible" | "none" | null;
  maker?: RankedOffer;
  store?: StoreOffer;
};

export const LABEL: Record<Recommendation, string> = {
  recommended: "Recommended",
  caution: "Caution",
  avoid: "Avoid",
  excluded: "Unverified",
};

export const labelColor = (l: Recommendation) => (l === "recommended" ? "var(--pass)" : l === "caution" ? "var(--warn)" : "var(--fail)");

export function fromMaker(o: RankedOffer): Item {
  return {
    key: `m:${o.offer.offer_id}`,
    kind: "maker",
    title: o.offer.title,
    variant: o.offer.kind === "resale" ? "Resale" : null,
    seller: o.offer.seller.name,
    domain: o.offer.seller.domain,
    photo: o.offer.photos[0] ?? null,
    price: `$${o.offer.price}`,
    was: null,
    label: o.recommendation,
    reason: o.reason,
    scorecard: o.scorecard,
    rating: null,
    dropship: null,
    maker: o,
  };
}

export function fromStore(s: StoreOffer): Item {
  return {
    key: `s:${s.id}`,
    kind: "store",
    title: s.title,
    variant: s.variant_title,
    seller: s.store.name,
    domain: s.store.public_domain,
    photo: s.photo,
    price: formatPrice(s.price_minor, s.currency),
    was: s.list_price_minor ? formatPrice(s.list_price_minor, s.currency) : null,
    label: s.recommendation,
    reason: s.reason,
    scorecard: s.scorecard,
    rating: s.rating,
    dropship: s.check.dropship.level,
    store: s,
  };
}

const RANK: Record<Recommendation, number> = { recommended: 0, caution: 1, avoid: 2, excluded: 3 };

// Labels first, then the overall score: the same order the agent ranks by.
export const byTrust = (a: Item, b: Item) => RANK[a.label] - RANK[b.label] || b.scorecard.overall - a.scorecard.overall;
export const priceOf = (i: Item) => Number(i.price.replace(/[^0-9.]/g, "")) || 0;
