// The shopper's agent (§8.1): a tool-calling loop, capped at 30 steps, over the tools below. It first
// makes sure it knows what to look for (asking the shopper when it doesn't), then searches VeriChainX
// makers and real Shopify stores. The verification and the recommendation labels are computed in code;
// the model chooses the order and writes the reasons. If the model fails, a scripted policy finishes
// from the same state.
import { generateText, hasToolCall, stepCountIs, tool, type ToolSet } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { costUsd, modelChain, resolveModel } from "../ai/models";
import { budgetLeft, recordUsage } from "../ai/reason";
import { appUrl, cluster, env } from "../env";
import { serviceAgentKey, serviceAgentPubkey } from "../market/merchants";
import { offerUrls } from "../market/offers";
import { formatPrice, searchCatalog, type StoreProduct } from "../market/shopify-catalog";
import { rankOf, verifyOffer, type Recommendation, type Verification } from "../verify";
import { makerScorecard, storeScorecard, type Scorecard } from "../verify/scorecard";
import { checkStore, type StoreCheck } from "../verify/store";
import { signEnvelope, solanaAccount, verifySolanaEnvelope, type DeclineBody, type Envelope, type NeedBody, type OfferBody } from "./envelope";
import { answerNeed, budgetFrom, hostedMerchants } from "./merchant";
import { askPeer, peerBases, peerInfo, verifyWithPeer, type PeerInfo } from "./peers";

export type TraceStep = { step: number; tool: string; input: unknown; output: unknown; ms: number };

export type RankedOffer = {
  offer: OfferBody;
  envelope_id: string;
  from: string;
  source: string;
  verification: Verification | null;
  external?: { chain: string; verified: boolean; reason?: string };
  recommendation: Recommendation;
  reason: string;
  rank: number;
  scorecard: Scorecard;
};

export type Turn = { role: "shopper" | "agent"; text: string };

// What the agent has understood so far; carried from turn to turn.
export type Brief = { item?: string; budget_usd?: number; size?: string; ships_to?: string };

export type StoreOffer = StoreProduct & { check: StoreCheck; recommendation: Recommendation; reason: string; rank: number; scorecard: Scorecard };

export type ShopResult = {
  run_id: string;
  engine: string;
  need: NeedBody;
  brief: Brief;
  conversation: Turn[];
  // Set when the agent needs an answer before it searches.
  question?: { text: string; options: string[] };
  trace: TraceStep[];
  offers: RankedOffer[];
  stores: StoreOffer[];
  declines: { from: string; name: string; reason: string }[];
  purchase?: { offer_id: string; pay_url: string; blink_url: string; item_url: string };
  answer: string;
  tokens: { in: number; out: number; cost_usd: number };
};

type Collected = { envelope: Envelope<OfferBody>; source: string; peer?: PeerInfo };

class Run {
  trace: TraceStep[] = [];
  merchants: { id: string; name: string; endpoint: string; peer?: PeerInfo }[] = [];
  offers = new Map<string, Collected>();
  declines: ShopResult["declines"] = [];
  verifications = new Map<string, Promise<Verification | null>>();
  externals = new Map<string, { chain: string; verified: boolean; reason?: string }>();
  ranked: RankedOffer[] | null = null;
  stores = new Map<string, { product: StoreProduct; check: Promise<StoreCheck> }>();
  storeRanked: StoreOffer[] | null = null;
  question: ShopResult["question"];
  purchase: ShopResult["purchase"];
  needEnvelope!: Envelope<NeedBody>;

  constructor(
    public need: NeedBody,
    public brief: Brief = {},
  ) {
    this.setNeed(need);
  }

  setNeed(need: NeedBody) {
    this.need = need;
    this.needEnvelope = signEnvelope(
      { type: "need", from: solanaAccount(cluster().caip2, serviceAgentPubkey()), body: need, ttlSeconds: env().OFFER_TTL_SECONDS },
      serviceAgentKey().secretKey,
    );
  }

  async record<T>(name: string, input: unknown, fn: () => Promise<T>, summarize: (r: T) => unknown = (r) => r): Promise<T> {
    const t = Date.now();
    const out = await fn();
    this.trace.push({ step: this.trace.length + 1, tool: name, input, output: summarize(out), ms: Date.now() - t });
    return out;
  }

  verification(offerId: string) {
    return this.verifications.get(offerId) ?? Promise.resolve(null);
  }
}

// ---- tools (shared by the model loop and the scripted engine) ----

async function discover(run: Run) {
  return run.record("discover_merchants", { need: run.need.text, budget: run.need.budget }, async () => {
    const hosted = await hostedMerchants();
    run.merchants = hosted.map((m) => ({ id: m.id, name: m.name, endpoint: appUrl(`/agent/v1/offers?merchant=${m.id}`) }));
    for (const base of peerBases()) {
      const p = await peerInfo(base);
      if (p) run.merchants.push({ id: base, name: p.name, endpoint: p.agent_endpoint, peer: p });
    }
    return run.merchants.map((m) => ({ name: m.name, endpoint: m.endpoint, network: m.peer ? m.peer.chains.join(",") : cluster().caip2 }));
  });
}

async function requestOffers(run: Run, ask?: { need?: string; budget?: number }) {
  if (ask?.need && ask.need !== run.need.text) run.setNeed({ ...run.need, text: ask.need, budget: ask.budget ?? run.need.budget });
  if (!run.merchants.length) await discover(run);
  return run.record(
    "request_offers",
    { need: run.need.text, budget: run.need.budget, merchants: run.merchants.length },
    async () => {
      const hosted = await hostedMerchants(run.merchants.filter((m) => !m.peer).map((m) => m.id));
      const replies = await Promise.all([
        ...hosted.map(async (m) => {
          try {
            const r = await Promise.race([
              answerNeed(m, run.needEnvelope),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 20_000)),
            ]);
            return r.map((e) => ({ e, source: m.name, peer: undefined as PeerInfo | undefined }));
          } catch (err) {
            run.declines.push({ from: m.agentPubkey, name: m.name, reason: `No reply: ${(err as Error).message}` });
            return [];
          }
        }),
        (async () => {
          const { resaleOffersFor } = await import("../market/resale");
          const offers = await resaleOffersFor(run.need, run.needEnvelope.id, run.needEnvelope.from).catch(() => []);
          return offers.map((e) => ({ e: e as Envelope, source: "Resale desk", peer: undefined as PeerInfo | undefined }));
        })(),
        ...run.merchants
          .filter((m) => m.peer)
          .map(async (m) => {
            try {
              return (await askPeer(m.peer!, run.needEnvelope)).map((e) => ({ e, source: m.name, peer: m.peer }));
            } catch (err) {
              run.declines.push({ from: m.endpoint, name: m.name, reason: `No reply: ${(err as Error).message}` });
              return [];
            }
          }),
      ]);
      for (const { e, source, peer } of replies.flat()) {
        if (e.type === "decline") {
          run.declines.push({ from: e.from, name: source, reason: (e.body as DeclineBody).reason });
          continue;
        }
        if (e.type !== "offer") continue;
        const env = e as Envelope<OfferBody>;
        const id = env.body?.offer_id ?? env.id;
        run.offers.set(id, { envelope: env, source, peer });
        // Verification starts now so the per-offer tools can return quickly.
        if (peer && !env.from.startsWith("solana:")) {
          run.verifications.set(id, verifyWithPeer(peer, env).then((r) => {
            run.externals.set(id, { chain: env.body.chain, verified: r.ok, reason: r.reason });
            return null;
          }));
        } else {
          run.verifications.set(id, verifyOffer(env).catch((err) => {
            console.warn("[verify]", id, err);
            return null;
          }));
        }
      }
      return [...run.offers.entries()].map(([id, o]) => ({
        offer_id: id,
        seller: o.envelope.body.seller.name,
        title: o.envelope.body.title,
        price: o.envelope.body.price,
        kind: o.envelope.body.kind,
        signed_by: o.envelope.from,
        pitch: o.envelope.body.pitch,
      }));
    },
    (r) => ({ offers: r.length, declines: run.declines.length, list: r.map((o) => `${o.seller}: ${o.title} $${o.price}`) }),
  );
}

const checkView = (v: Verification | null, key: keyof Verification["checks"]) =>
  v ? { status: v.checks[key].status, summary: v.checks[key].summary, evidence: v.checks[key].evidence.map((e) => `${e.id}: ${e.text}`) } : { status: "unavailable" };

async function verifyTool(run: Run, name: string, key: keyof Verification["checks"], offerId: string) {
  return run.record(name, { offer_id: offerId }, async () => {
    if (!run.offers.has(offerId)) return { error: "unknown offer_id" };
    const v = await run.verification(offerId);
    const ext = run.externals.get(offerId);
    if (ext) return { status: ext.verified ? "pass" : "fail", summary: `Settles on ${ext.chain}; verified by its own app: ${ext.verified ? "yes" : ext.reason}` };
    const out: Record<string, unknown> = checkView(v, key);
    if (key === "risk" && v) out.score = v.seller_risk;
    if (key === "photos" && v) out.product_score = v.product_score;
    return out;
  });
}

// ---- real stores (Shopify's Global Catalog) ----

async function searchStores(run: Run, q: { query: string; max_price_usd?: number; ships_to?: string; size?: string }) {
  return run.record(
    "search_stores",
    q,
    async () => {
      try {
        const { products, total } = await searchCatalog({ query: q.query, maxPriceUsd: q.max_price_usd, shipsTo: q.ships_to, size: q.size, limit: 8 });
        for (const p of products) {
          if (run.stores.has(p.id)) continue;
          // Checks start now so check_store returns quickly.
          run.stores.set(p.id, { product: p, check: checkStore(p) });
        }
        return {
          found: total,
          results: products.map((p) => ({
            store_id: p.id,
            title: p.title,
            variant: p.variant_title,
            price: formatPrice(p.price_minor, p.currency),
            store: p.store.public_domain,
            rating: p.rating ? `${p.rating.value}/5 (${p.rating.count})` : null,
          })),
        };
      } catch (err) {
        return { error: (err as Error).message, results: [] };
      }
    },
    (r) => ({ found: r.found ?? 0, list: r.results.map((x) => `${x.store}: ${x.title} ${x.price}`), error: r.error }),
  );
}

async function checkStoreTool(run: Run, storeId: string) {
  return run.record("check_store", { store_id: storeId }, async () => {
    const s = run.stores.get(storeId);
    if (!s) return { error: "unknown store_id" };
    const c = await s.check;
    const card = storeScorecard(s.product, c, peerPrices(run, s.product.currency));
    return {
      label: c.recommendation,
      dropship: c.dropship.level,
      scores: Object.fromEntries([["overall", card.overall], ...card.rows.map((r) => [r.key, r.score === null ? `? (${r.note})` : `${r.score} (${r.note})`])]),
      evidence: c.evidence.map((e) => `${e.id}: ${e.text}`),
      reasons: c.reasons,
    };
  });
}

// Prices, in minor units, of everything found in this run in one currency (makers' USDC counts as USD):
// what the value score compares against.
function peerPrices(run: Run, currency: string) {
  const prices = [...run.stores.values()].filter((s) => s.product.currency === currency).map((s) => s.product.price_minor);
  if (currency === "USD") for (const o of run.offers.values()) prices.push(Math.round(Number(o.envelope.body.price) * 100));
  return prices;
}

async function rankStores(run: Run, order: Map<string, number>, reasons: Map<string, string>) {
  const rows: StoreOffer[] = [];
  for (const [id, s] of run.stores) {
    const check = await s.check;
    const modelReason = reasons.get(id);
    const reason = check.recommendation === "avoid" ? check.reasons.join("; ") : (modelReason ?? check.reasons.join("; "));
    const scorecard = storeScorecard(s.product, check, peerPrices(run, s.product.currency));
    rows.push({ ...s.product, check, recommendation: check.recommendation, reason, rank: 0, scorecard });
  }
  // Within a label, the scorecard decides; the model's order only breaks near-ties (within 5 points).
  rows.sort(
    (a, b) =>
      rankOf(a.recommendation) - rankOf(b.recommendation) ||
      (Math.abs(b.scorecard.overall - a.scorecard.overall) > 5 ? b.scorecard.overall - a.scorecard.overall : 0) ||
      (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99) ||
      b.scorecard.overall - a.scorecard.overall,
  );
  rows.forEach((r, i) => (r.rank = i + 1));
  run.storeRanked = rows;
  return rows;
}

async function present(run: Run, ranked: { offer_id: string; reason: string }[]) {
  return run.record("present_recommendations", { ranked }, async () => {
    const order = new Map(ranked.map((r, i) => [r.offer_id, i]));
    const reasons = new Map(ranked.map((r) => [r.offer_id, r.reason]));
    const rows: RankedOffer[] = [];
    for (const [id, o] of run.offers) {
      const v = await run.verification(id);
      const ext = run.externals.get(id);
      // Guardrail: the label comes from the checks, never from the model (§8.1).
      const recommendation: Recommendation = v ? v.recommendation : ext?.verified ? "caution" : "excluded";
      const modelReason = reasons.get(id);
      const reason =
        recommendation === "avoid" || recommendation === "excluded"
          ? (v?.reasons.join("; ") ?? ext?.reason ?? "Could not be verified")
          : (modelReason ?? v?.reasons.join("; ") ?? "");
      rows.push({
        offer: o.envelope.body,
        envelope_id: o.envelope.id,
        from: o.envelope.from,
        source: o.source,
        verification: v,
        external: ext,
        recommendation,
        reason,
        rank: 0,
        scorecard: makerScorecard(o.envelope.body, v, recommendation, peerPrices(run, "USD")),
      });
    }
    rows.sort(
      (a, b) =>
        rankOf(a.recommendation) - rankOf(b.recommendation) ||
        (Math.abs(b.scorecard.overall - a.scorecard.overall) > 5 ? b.scorecard.overall - a.scorecard.overall : 0) ||
        (order.get(a.offer.offer_id) ?? 99) - (order.get(b.offer.offer_id) ?? 99) ||
        b.scorecard.overall - a.scorecard.overall ||
        Number(BigInt(a.offer.price_units) - BigInt(b.offer.price_units)),
    );
    rows.forEach((r, i) => (r.rank = i + 1));
    run.ranked = rows;
    const stores = await rankStores(run, order, reasons);
    return [
      ...rows.map((r) => ({ rank: r.rank, offer_id: r.offer.offer_id, title: r.offer.title, seller: r.offer.seller.name, label: r.recommendation, score: r.scorecard.overall, reason: r.reason })),
      ...stores.map((r) => ({ rank: r.rank, store_id: r.id, title: r.title, store: r.store.public_domain, label: r.recommendation, score: r.scorecard.overall, reason: r.reason })),
    ];
  });
}

async function preparePurchaseTool(run: Run, offerId: string) {
  return run.record("prepare_purchase", { offer_id: offerId }, async () => {
    const o = run.offers.get(offerId);
    if (!o) return { error: "unknown offer_id" };
    const v = await run.verification(offerId);
    if (!v || v.recommendation === "avoid" || v.recommendation === "excluded") {
      return { error: `Refused: this offer is ${v?.recommendation ?? "unverified"} (${v?.reasons.join("; ") ?? "no verification"})` };
    }
    const urls = offerUrls(offerId, o.envelope.body.asset);
    run.purchase = { offer_id: offerId, ...urls };
    return { ...urls, note: "The shopper signs one transaction in their wallet: USDC to the seller, the fee to the treasury and the NFT to the shopper." };
  });
}

// ---- the brief: what to look for ----

const COUNTRIES: [RegExp, string][] = [
  [/\b(south africa|za|rsa|cape town|johannesburg|joburg|durban|pretoria)\b/i, "ZA"],
  [/\b(united states|usa|america)\b/i, "US"],
  [/\bUS\b/, "US"],
  [/\b(united kingdom|england|london|britain)\b/i, "GB"],
  [/\bUK\b(?!\s*\d)/i, "GB"],
  [/\b(canada)\b/i, "CA"],
  [/\b(australia)\b/i, "AU"],
  [/\b(nigeria|lagos)\b/i, "NG"],
  [/\b(kenya|nairobi)\b/i, "KE"],
  [/\b(germany)\b/i, "DE"],
  [/\b(france)\b/i, "FR"],
  [/\b(india)\b/i, "IN"],
];
const APPAREL = /\b(tracksuit|hoodie|jacket|shirt|t-shirt|tee|jeans|pants|trousers|shorts|dress|skirt|coat|sweater|jumper|top|leggings|joggers|sneakers|shoes|boots|trainers|sandals|heels)\b/i;
// "size m", "size 10"; shoe sizes "UK 9"; letter sizes only in capitals, so "s" or "m" in a sentence don't count.
const SIZES = [/\bsize\s*(xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|\d{1,2}(?:\.5)?)\b/i, /\b(?:uk|us|eu)\s*(\d{1,2}(?:\.5)?)\b/i, /\b(XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL)\b/];

// Rule-based reading of the conversation; the model does this itself when one is available.
export function briefFrom(turns: Turn[], hints: { country?: string } = {}, prior: Brief = {}): Brief {
  const said = turns.filter((t) => t.role === "shopper").map((t) => t.text);
  const all = said.join(" \n ");
  const brief: Brief = { ...prior };
  if (!brief.item && said[0]) {
    brief.item = said[0]
      .replace(/(?:under|below|less than|max(?:imum)?|up to)\s*\$?\s*\d[\d,]*/gi, "")
      .replace(new RegExp(SIZES[0].source, "gi"), "")
      .replace(new RegExp(SIZES[1].source, "gi"), "")
      .replace(new RegExp(SIZES[2].source, "g"), "")
      .replace(/[,;]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  const budget = said.map((t) => budgetFrom(t) ?? (/^\s*\$?\s*(\d[\d,]*)\s*$/.test(t) ? Number(t.replace(/[^\d]/g, "")) : undefined)).filter(Boolean).at(-1);
  if (budget) brief.budget_usd = budget;
  const size = SIZES.map((re) => all.match(re)?.[1]).find(Boolean);
  if (size) brief.size = size.toUpperCase();
  const country = COUNTRIES.find(([re]) => re.test(all))?.[1];
  if (country) brief.ships_to = country;
  else if (!brief.ships_to && hints.country) brief.ships_to = hints.country;
  return brief;
}

// One short question about whatever is still missing, or null when the agent can search.
export function nextQuestion(brief: Brief, asked: number): ShopResult["question"] | null {
  if (asked >= 2) return null;
  const missing: string[] = [];
  if (!brief.budget_usd) missing.push("budget");
  if (brief.item && APPAREL.test(brief.item) && !brief.size) missing.push("size");
  if (!brief.ships_to) missing.push("country");
  if (!missing.length) return null;
  const want = missing.slice(0, 2);
  const text =
    want.length === 2
      ? `Happy to find that. What's your ${want[0] === "budget" ? "budget" : "size"}, and ${want[1] === "country" ? "which country should it ship to" : `what ${want[1]}`}?`
      : want[0] === "budget"
        ? "What's your budget?"
        : want[0] === "size"
          ? "What size do you need?"
          : "Which country should it ship to?";
  const options =
    want[0] === "budget" ? ["Under $50", "Under $100", "Under $200", "No limit"] : want[0] === "size" ? ["S", "M", "L", "XL"] : ["South Africa", "United States", "United Kingdom"];
  return { text, options };
}

// ---- engines ----

async function scripted(run: Run, wantBuy: boolean) {
  if (!run.merchants.length) await discover(run);
  if (!run.offers.size && !run.trace.some((s) => s.tool === "request_offers")) await requestOffers(run);
  if (!run.trace.some((s) => s.tool === "search_stores") && run.brief.item) {
    await searchStores(run, { query: run.brief.item, max_price_usd: run.brief.budget_usd, ships_to: run.brief.ships_to, size: run.brief.size });
  }
  if (!run.ranked) {
    // Only the checks the model didn't already run.
    const done = new Set(run.trace.map((s) => `${s.tool}:${(s.input as { offer_id?: string; store_id?: string })?.offer_id ?? (s.input as { store_id?: string })?.store_id}`));
    for (const id of run.offers.keys()) {
      for (const [tool, key] of [["verify_seller", "seller"], ["verify_ownership", "ownership"], ["verify_item", "origin"], ["assess_seller_risk", "risk"]] as const) {
        if (!done.has(`${tool}:${id}`)) await verifyTool(run, tool, key, id);
      }
    }
    for (const id of run.stores.keys()) if (!done.has(`check_store:${id}`)) await checkStoreTool(run, id);
    await present(run, []);
  }
  if (wantBuy && !run.purchase) {
    const top = run.ranked?.find((r) => r.recommendation === "recommended");
    if (top) await preparePurchaseTool(run, top.offer.offer_id);
  }
}

function scriptedAnswer(run: Run) {
  const ranked = run.ranked ?? [];
  const stores = (run.storeRanked ?? []).filter((s) => s.recommendation !== "avoid");
  const parts: string[] = [];
  const topNet = ranked.find((r) => r.recommendation === "recommended");
  if (topNet) parts.push(`From a verified maker: ${topNet.offer.title} from ${topNet.offer.seller.name} for $${topNet.offer.price} USDC, with its ownership NFT. ${topNet.reason}.`);
  const topStore = stores[0];
  if (topStore) {
    parts.push(
      `From real stores: ${topStore.title}${topStore.variant_title ? ` (${topStore.variant_title})` : ""} at ${topStore.store.public_domain} for ${formatPrice(topStore.price_minor, topStore.currency)}, scoring ${topStore.scorecard.overall}/100${topStore.recommendation === "recommended" ? "" : `, with caution: ${topStore.reason}`}. You'd check out on the store; there's no ownership NFT.`,
    );
  }
  const avoid = [...ranked.filter((r) => r.recommendation === "avoid").map((a) => `${a.offer.seller.name}'s ${a.offer.title} (${a.reason})`), ...(run.storeRanked ?? []).filter((s) => s.recommendation === "avoid").map((s) => `${s.store.public_domain}'s ${s.title} (${s.reason})`)];
  if (avoid.length) parts.push(`Avoid ${avoid.join("; ")}.`);
  const dropped = stores.filter((s) => s.check.dropship.level === "likely").map((s) => s.store.public_domain);
  if (dropped.length) parts.push(`${[...new Set(dropped)].join(", ")} look${dropped.length === 1 ? "s" : ""} dropshipped: a supplier ships the order, often slowly, so quality is harder to judge.`);
  if (parts.length) return parts.join(" ");
  return run.declines.length || run.stores.size === 0 ? "I couldn't find a match for that. Try describing it differently, or raise the budget." : "Nothing I found passed the checks.";
}

const SYSTEM = `You are the shopper's own agent. You work only for the shopper, never for a shop.
Work in this order:
1. Make sure you know what to look for: the item, a budget, a size for clothing or shoes, and the country
   to ship to. If something important is missing, call ask_shopper with ONE short, friendly question
   (cover at most two details) and 2-5 short options the shopper can tap, then stop. Never ask about
   something the shopper already said or the hints give you. Ask at most twice in a conversation; after
   that, search with what you have.
2. Search both places, in parallel:
   - request_offers: VeriChainX makers. Their items carry ownership NFTs on Solana and are paid in USDC.
   - search_stores: real Shopify stores. Pass a concise product query, max_price_usd, ships_to as an
     ISO country code, and the size.
3. Check every result in parallel: for VeriChainX offers verify_seller, verify_ownership, verify_item and
   assess_seller_risk; for store results check_store. check_store returns a scorecard (authentic, seller,
   quality, value, delivery, each 0-100 with a note) and whether the store looks dropshipped.
4. present_recommendations with every offer_id and store_id ranked best first, each with a one-sentence
   reason citing the evidence and the scorecard (e.g. strong reviews, slow delivery, likely dropshipped).
   Don't start the reason with the label or quote score numbers; both are shown on the card. Within a label, results are
   ordered by their overall score; your order only breaks near-ties.
5. Only call prepare_purchase if the shopper asked to buy a VeriChainX offer.
Then answer in at most four short sentences (under 90 words): the best one or two options and why, and
what to be careful with. "Avoid" means only results labelled avoid; for caution say "be careful with". If
stores look dropshipped, say so once and what it means (a supplier ships it, often slowly; quality is
harder to judge). Say plainly that store items are bought on the store's own checkout with no ownership NFT.
Never invent offers, prices or checks. Labels come from the checks; you cannot change them.`;

function buildTools(run: Run): ToolSet {
  const id = z.object({ offer_id: z.string() });
  return {
    ask_shopper: tool({
      description: "Ask the shopper one short question before searching, with 2-5 tap-able options. Ends your turn.",
      inputSchema: z.object({ question: z.string(), options: z.array(z.string()).max(5) }),
      execute: async ({ question, options }) => {
        run.question = { text: question, options };
        run.trace.push({ step: run.trace.length + 1, tool: "ask_shopper", input: { question, options }, output: "waiting for the shopper", ms: 0 });
        return { asked: true };
      },
    }),
    discover_merchants: tool({
      description: "Find VeriChainX merchant agents for this need",
      inputSchema: z.object({ need: z.string(), budget: z.number().optional() }),
      execute: () => discover(run),
    }),
    request_offers: tool({
      description: "Send the need to every VeriChainX merchant agent and collect their signed offers",
      inputSchema: z.object({ need: z.string(), budget: z.number().optional() }),
      execute: (q) => requestOffers(run, q),
    }),
    search_stores: tool({
      description: "Search real Shopify stores (Shopify's Global Catalog) for products in stock",
      inputSchema: z.object({ query: z.string(), max_price_usd: z.number().optional(), ships_to: z.string().length(2).optional(), size: z.string().optional() }),
      execute: (q) => searchStores(run, q),
    }),
    check_store: tool({
      description: "Check a store result: its own domain and age, reviews, refund policy, replica wording, VeriChainX registration",
      inputSchema: z.object({ store_id: z.string() }),
      execute: ({ store_id }) => checkStoreTool(run, store_id),
    }),
    verify_seller: tool({ description: "Check the offer's signature, the seller's verified domain and payout wallet", inputSchema: id, execute: ({ offer_id }) => verifyTool(run, "verify_seller", "seller", offer_id) }),
    verify_ownership: tool({ description: "Check on chain that the seller holds the item's NFT and it is listed for settlement", inputSchema: id, execute: ({ offer_id }) => verifyTool(run, "verify_ownership", "ownership", offer_id) }),
    verify_item: tool({
      description: "Check the item's origin record and compare the listing photos with its origin fingerprint",
      inputSchema: id,
      execute: async ({ offer_id }) => {
        const origin = await verifyTool(run, "verify_item", "origin", offer_id);
        const v = await run.verification(offer_id);
        return { origin, photos: checkView(v, "photos"), product_score: v?.product_score };
      },
    }),
    assess_seller_risk: tool({ description: "Seller risk 0-100 from wallet age, sales and listing signals", inputSchema: id, execute: ({ offer_id }) => verifyTool(run, "assess_seller_risk", "risk", offer_id) }),
    present_recommendations: tool({
      description: "Final ranked list, best first, with a reason for each offer_id and store_id",
      inputSchema: z.object({ ranked: z.array(z.object({ id: z.string(), reason: z.string() })) }),
      execute: ({ ranked }) => present(run, ranked.map((r) => ({ offer_id: r.id, reason: r.reason }))),
    }),
    prepare_purchase: tool({
      description: "Get the Solana Pay and Blink links for a VeriChainX offer the shopper wants to buy",
      inputSchema: id,
      execute: ({ offer_id }) => preparePurchaseTool(run, offer_id),
    }),
  };
}

export async function shop(input: { message: string; session_id?: string; engine?: "llm" | "scripted"; country?: string }): Promise<ShopResult> {
  const prev = input.session_id ? await db().query.agentRuns.findFirst({ where: eq(schema.agentRuns.id, input.session_id) }) : null;
  const prior = (prev?.result as Partial<ShopResult> | null) ?? null;
  const conversation: Turn[] = [...(prior?.conversation ?? []), { role: "shopper", text: input.message }];
  const asked = conversation.filter((t) => t.role === "agent" && t.text.trim().endsWith("?")).length;
  const brief = briefFrom(conversation, { country: input.country }, prior?.brief);
  const wantBuy = /\b(buy|order|purchase|get me|checkout)\b/i.test(input.message);
  const need: NeedBody = { text: brief.item ?? input.message, budget: brief.budget_usd, currency: "USDC" };
  const run = new Run(need, brief);

  // A follow-up in the same session can buy from the last ranked list without searching again.
  if (input.session_id && wantBuy) {
    const pick = pickFromMessage(input.message, prior?.offers ?? []);
    if (pick) {
      const envelope = (await db().query.offers.findFirst({ where: eq(schema.offers.id, pick.offer.offer_id) }))?.envelope as Envelope<OfferBody> | undefined;
      if (envelope && verifySolanaEnvelope(envelope).ok) {
        run.offers.set(pick.offer.offer_id, { envelope, source: pick.source });
        run.verifications.set(pick.offer.offer_id, verifyOffer(envelope, { photos: false }));
        await preparePurchaseTool(run, pick.offer.offer_id);
        await present(run, [{ offer_id: pick.offer.offer_id, reason: pick.reason }]);
        return finish(run, "scripted", conversation, run.purchase ? `Ready: sign one transaction in your wallet to buy ${pick.offer.title} for $${pick.offer.price} USDC.` : "That offer can't be bought: it no longer passes the checks.", { in: 0, out: 0, model: "" });
      }
    }
  }

  const engine = input.engine ?? env().AGENT_ENGINE;
  const chain = engine === "llm" ? modelChain("agent") : [];
  let answer = "";
  let usage = { in: 0, out: 0, model: "" };
  let used = "scripted";
  if (chain.length && (await budgetLeft()) > 0) {
    const transcript = conversation.map((t) => `${t.role === "shopper" ? "Shopper" : "You"}: ${t.text}`).join("\n");
    const known = Object.entries(brief).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(", ");
    const hints = [
      known && `Known so far: ${known}.`,
      input.country && `The shopper is browsing from ${input.country}. Ship there unless they say otherwise; don't ask about the country, just mention it in your answer.`,
      asked >= 2 && "You have already asked twice: search now with what you have.",
    ]
      .filter(Boolean)
      .join("\n");
    for (const id of chain) {
      try {
        const r = await generateText({
          model: resolveModel(id),
          system: SYSTEM,
          prompt: `${transcript}${hints ? `\n\nHints:\n${hints}` : ""}`,
          tools: buildTools(run),
          stopWhen: [stepCountIs(30), hasToolCall("ask_shopper")],
          maxRetries: 1,
          abortSignal: AbortSignal.timeout(150_000),
        });
        usage = { in: usage.in + (r.totalUsage.inputTokens ?? 0), out: usage.out + (r.totalUsage.outputTokens ?? 0), model: id };
        answer = run.question?.text ?? r.text.trim();
        used = id;
        break;
      } catch (err) {
        console.warn(`[agent] ${id} failed: ${(err as Error).message.slice(0, 200)}`);
        run.question = undefined;
      }
    }
  }
  if (run.question) return finish(run, used, conversation, run.question.text, usage);

  // Scripted engine: ask by rule, or finish what the model left undone (same tools, same state).
  if (!answer) {
    const q = nextQuestion(brief, asked);
    if (q) {
      run.question = q;
      run.trace.push({ step: run.trace.length + 1, tool: "ask_shopper", input: q, output: "waiting for the shopper", ms: 0 });
      return finish(run, used === "scripted" ? "scripted" : `${used}+scripted`, conversation, q.text, usage);
    }
  }
  await scripted(run, wantBuy);
  if (!answer) {
    answer = scriptedAnswer(run);
    if (used !== "scripted") used = `${used}+scripted`;
  }
  return finish(run, used, conversation, answer, usage);
}

// For other developers' agents (the MCP server): one search with no conversation. Searches VeriChainX
// makers and Shopify stores, runs every check, and returns the ranked results with labels and scorecards.
export async function findVerified(brief: Brief & { item: string }) {
  const run = new Run({ text: brief.item, budget: brief.budget_usd, currency: "USDC" }, brief);
  await scripted(run, false);
  return { offers: run.ranked ?? [], stores: run.storeRanked ?? [], declines: run.declines, steps: run.trace.length };
}

// Payment links for a VeriChainX offer that still passes the checks. The shopper signs the transaction
// in their own wallet; nothing here can move funds.
export async function purchaseLinks(offerId: string) {
  const envelope = (await db().query.offers.findFirst({ where: eq(schema.offers.id, offerId) }))?.envelope as Envelope<OfferBody> | undefined;
  if (!envelope || !verifySolanaEnvelope(envelope).ok) return { error: "Unknown or invalid offer_id" };
  const v = await verifyOffer(envelope, { photos: false });
  if (v.recommendation === "avoid" || v.recommendation === "excluded") return { error: `Refused: this offer is ${v.recommendation} (${v.reasons.join("; ")})` };
  return {
    offer_id: offerId,
    title: envelope.body.title,
    price_usdc: envelope.body.price,
    label: v.recommendation,
    ...offerUrls(offerId, envelope.body.asset),
    note: "The shopper signs one transaction in their own wallet: USDC to the seller, the fee to the treasury and the NFT to the shopper.",
  };
}

function pickFromMessage(message: string, offers: RankedOffer[]) {
  const n = message.match(/\b(first|second|third|1st|2nd|3rd|#?\d)\b/i)?.[1]?.toLowerCase();
  const idx = n ? ({ first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2 } as Record<string, number>)[n] ?? Number(n.replace("#", "")) - 1 : 0;
  const words = message.toLowerCase();
  return offers.find((o) => words.includes(o.offer.title.toLowerCase())) ?? offers[idx] ?? null;
}

async function finish(run: Run, engine: string, conversation: Turn[], answer: string, usage: { in: number; out: number; model: string }): Promise<ShopResult> {
  const result: Omit<ShopResult, "run_id"> = {
    engine,
    need: run.need,
    brief: run.brief,
    conversation: [...conversation, { role: "agent", text: answer }],
    question: run.question,
    trace: run.trace,
    offers: run.ranked ?? [],
    stores: run.storeRanked ?? [],
    declines: run.declines,
    purchase: run.purchase,
    answer,
    tokens: { in: usage.in, out: usage.out, cost_usd: usage.model ? costUsd(usage.model, usage.in, usage.out) : 0 },
  };
  const shopper = conversation.filter((t) => t.role === "shopper").map((t) => t.text).join(" / ");
  const runId = await recordUsage(`shop: ${shopper}`.slice(0, 500), usage.model || "scripted", usage.in, usage.out, {
    steps: run.trace,
    result: { ...result, offers: result.offers.map((o) => ({ ...o, verification: null })) },
  });
  return { run_id: runId, ...result };
}
