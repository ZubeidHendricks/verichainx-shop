// The shopper's agent (§8.1): a tool-calling loop, capped at 30 steps, over the tools below. The
// verification and the recommendation labels are computed in code; the model chooses the order and
// writes the reasons. If the model fails, a scripted policy finishes from the same state.
import { generateText, stepCountIs, tool, type ToolSet } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { costUsd, modelChain, resolveModel } from "../ai/models";
import { budgetLeft, recordUsage } from "../ai/reason";
import { appUrl, cluster, env } from "../env";
import { serviceAgentKey, serviceAgentPubkey } from "../market/merchants";
import { offerUrls } from "../market/offers";
import { rankOf, verifyOffer, type Recommendation, type Verification } from "../verify";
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
};

export type ShopResult = {
  run_id: string;
  engine: string;
  need: NeedBody;
  trace: TraceStep[];
  offers: RankedOffer[];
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
  purchase: ShopResult["purchase"];
  needEnvelope: Envelope<NeedBody>;

  constructor(public need: NeedBody) {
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

async function requestOffers(run: Run) {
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
      });
    }
    rows.sort(
      (a, b) =>
        rankOf(a.recommendation) - rankOf(b.recommendation) ||
        (order.get(a.offer.offer_id) ?? 99) - (order.get(b.offer.offer_id) ?? 99) ||
        (b.verification?.product_score ?? 0) - (a.verification?.product_score ?? 0) ||
        Number(BigInt(a.offer.price_units) - BigInt(b.offer.price_units)),
    );
    rows.forEach((r, i) => (r.rank = i + 1));
    run.ranked = rows;
    return rows.map((r) => ({ rank: r.rank, offer_id: r.offer.offer_id, title: r.offer.title, seller: r.offer.seller.name, label: r.recommendation, reason: r.reason }));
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

// ---- engines ----

async function scripted(run: Run, wantBuy: boolean) {
  if (!run.merchants.length) await discover(run);
  if (!run.offers.size && !run.trace.some((s) => s.tool === "request_offers")) await requestOffers(run);
  if (!run.ranked) {
    // Only the checks the model didn't already run.
    const done = new Set(run.trace.map((s) => `${s.tool}:${(s.input as { offer_id?: string })?.offer_id}`));
    for (const id of run.offers.keys()) {
      for (const [tool, key] of [["verify_seller", "seller"], ["verify_ownership", "ownership"], ["verify_item", "origin"], ["assess_seller_risk", "risk"]] as const) {
        if (!done.has(`${tool}:${id}`)) await verifyTool(run, tool, key, id);
      }
    }
    await present(run, []);
  }
  if (wantBuy && !run.purchase) {
    const top = run.ranked?.find((r) => r.recommendation === "recommended");
    if (top) await preparePurchaseTool(run, top.offer.offer_id);
  }
}

function scriptedAnswer(run: Run) {
  const ranked = run.ranked ?? [];
  if (!ranked.length) {
    return run.declines.length
      ? `No merchant had a match. ${run.declines.map((d) => `${d.name}: ${d.reason}`).join(". ")}.`
      : "No offers came back for that request.";
  }
  const top = ranked[0];
  const avoid = ranked.filter((r) => r.recommendation === "avoid");
  return [
    top.recommendation === "recommended"
      ? `Best match: ${top.offer.title} from ${top.offer.seller.name} for $${top.offer.price} USDC. ${top.reason}.`
      : `No offer passed every check. The closest is ${top.offer.title} from ${top.offer.seller.name} (${top.recommendation}): ${top.reason}.`,
    avoid.length ? `Avoid ${avoid.map((a) => `${a.offer.seller.name}'s ${a.offer.title} (${a.reason})`).join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const SYSTEM = `You are a shopper's agent on VeriChainX, a network of verified sellers on Solana.
Work in this order:
1. discover_merchants, then request_offers with the shopper's need and budget.
2. For every offer: verify_seller, verify_ownership, verify_item and assess_seller_risk. Call tools for
   several offers in parallel.
3. present_recommendations with every offer_id ranked best first and a one-sentence reason each that cites
   the evidence (for example "NFT held by seller, origin record verified, photo score 88").
4. Only call prepare_purchase if the shopper asked to buy.
Then answer the shopper in at most four sentences: the best option, why, and anything to avoid and why.
Never invent offers, prices or checks. Offers that fail seller or ownership checks are labelled by the
system; you cannot recommend them.`;

function buildTools(run: Run): ToolSet {
  const id = z.object({ offer_id: z.string() });
  return {
    discover_merchants: tool({
      description: "Find merchant agents on the network for this need",
      inputSchema: z.object({ need: z.string(), budget: z.number().optional() }),
      execute: () => discover(run),
    }),
    request_offers: tool({
      description: "Send the need to every merchant agent and collect their signed offers",
      inputSchema: z.object({ need: z.string(), budget: z.number().optional() }),
      execute: () => requestOffers(run),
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
      description: "Final ranked list, best first, with a reason for each offer",
      inputSchema: z.object({ ranked: z.array(z.object({ offer_id: z.string(), reason: z.string() })) }),
      execute: ({ ranked }) => present(run, ranked),
    }),
    prepare_purchase: tool({
      description: "Get the Solana Pay and Blink links for an offer the shopper wants to buy",
      inputSchema: id,
      execute: ({ offer_id }) => preparePurchaseTool(run, offer_id),
    }),
  };
}

export async function shop(input: { message: string; session_id?: string; engine?: "llm" | "scripted" }): Promise<ShopResult> {
  const budget = budgetFrom(input.message);
  const need: NeedBody = { text: input.message, budget, currency: "USDC" };
  const wantBuy = /\b(buy|order|purchase|get me|checkout)\b/i.test(input.message);
  const run = new Run(need);

  // A follow-up in the same session can buy from the last ranked list without searching again.
  if (input.session_id && wantBuy) {
    const prev = await db().query.agentRuns.findFirst({ where: eq(schema.agentRuns.id, input.session_id) });
    const prior = (prev?.result as ShopResult | null)?.offers ?? [];
    const pick = pickFromMessage(input.message, prior);
    if (pick) {
      const envelope = (await db().query.offers.findFirst({ where: eq(schema.offers.id, pick.offer.offer_id) }))?.envelope as Envelope<OfferBody> | undefined;
      if (envelope && verifySolanaEnvelope(envelope).ok) {
        run.offers.set(pick.offer.offer_id, { envelope, source: pick.source });
        run.verifications.set(pick.offer.offer_id, verifyOffer(envelope, { photos: false }));
        await preparePurchaseTool(run, pick.offer.offer_id);
        await present(run, [{ offer_id: pick.offer.offer_id, reason: pick.reason }]);
        return finish(run, "scripted", input, run.purchase ? `Ready: sign one transaction in your wallet to buy ${pick.offer.title} for $${pick.offer.price} USDC.` : "That offer can't be bought: it no longer passes the checks.", { in: 0, out: 0, model: "" });
      }
    }
  }

  const engine = input.engine ?? env().AGENT_ENGINE;
  const chain = engine === "llm" ? modelChain("agent") : [];
  let answer = "";
  let usage = { in: 0, out: 0, model: "" };
  let used = "scripted";
  if (chain.length && (await budgetLeft()) > 0) {
    for (const id of chain) {
      try {
        const r = await generateText({
          model: resolveModel(id),
          system: SYSTEM,
          prompt: `Shopper: ${input.message}${budget ? `\nBudget: ${budget} USDC` : ""}${wantBuy ? "\nThe shopper wants to buy the best verified option." : ""}`,
          tools: buildTools(run),
          stopWhen: stepCountIs(30),
          maxRetries: 1,
          abortSignal: AbortSignal.timeout(150_000),
        });
        usage = { in: usage.in + (r.totalUsage.inputTokens ?? 0), out: usage.out + (r.totalUsage.outputTokens ?? 0), model: id };
        answer = r.text.trim();
        used = id;
        break;
      } catch (err) {
        console.warn(`[agent] ${id} failed: ${(err as Error).message.slice(0, 200)}`);
      }
    }
  }
  // Scripted engine, or finish what the model left undone (same tools, same state).
  await scripted(run, wantBuy);
  if (!answer) {
    answer = scriptedAnswer(run);
    if (used !== "scripted") used = `${used}+scripted`;
  }
  return finish(run, used, input, answer, usage);
}

function pickFromMessage(message: string, offers: RankedOffer[]) {
  const n = message.match(/\b(first|second|third|1st|2nd|3rd|#?\d)\b/i)?.[1]?.toLowerCase();
  const idx = n ? ({ first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2 } as Record<string, number>)[n] ?? Number(n.replace("#", "")) - 1 : 0;
  const words = message.toLowerCase();
  return offers.find((o) => words.includes(o.offer.title.toLowerCase())) ?? offers[idx] ?? null;
}

async function finish(run: Run, engine: string, input: { message: string }, answer: string, usage: { in: number; out: number; model: string }): Promise<ShopResult> {
  const result: Omit<ShopResult, "run_id"> = {
    engine,
    need: run.need,
    trace: run.trace,
    offers: run.ranked ?? [],
    declines: run.declines,
    purchase: run.purchase,
    answer,
    tokens: { in: usage.in, out: usage.out, cost_usd: usage.model ? costUsd(usage.model, usage.in, usage.out) : 0 },
  };
  const runId = await recordUsage(`shop: ${input.message}`.slice(0, 500), usage.model || "scripted", usage.in, usage.out, {
    steps: run.trace,
    result: { ...result, offers: result.offers.map((o) => ({ ...o, verification: null })) },
  });
  return { run_id: runId, ...result };
}
