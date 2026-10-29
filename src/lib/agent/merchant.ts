// Merchant agents (§8.2), run by the service in v1. Each answers a need from its own catalogue with
// signed offers. Price and asset come from the database; a model only writes the pitch.
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { reasonJson } from "../ai/reason";
import { cluster, env } from "../env";
import { fromUsdc, toUsdc } from "../money";
import type { Item } from "../market/items";
import { agentSecret, type Merchant } from "../market/merchants";
import { createOffer } from "../market/offers";
import { signEnvelope, solanaAccount, verifySolanaEnvelope, type DeclineBody, type Envelope, type NeedBody, type OfferBody } from "./envelope";

const STOP = new Set(["a", "an", "the", "for", "under", "below", "less", "than", "with", "and", "or", "me", "my", "i", "want", "need", "find", "get", "some", "something", "to", "of", "in", "on", "usd", "usdc", "dollars", "around", "about", "max", "budget", "please", "looking"]);

export function tokens(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => w.replace(/(es|s)$/, ""));
}

// Parses "under $400", "max 400", "$400" from free text.
export function budgetFrom(text: string): number | undefined {
  const m = text.match(/(?:under|below|less than|max(?:imum)?|up to|<=?)\s*\$?\s*(\d[\d,]*(?:\.\d+)?)/i) ?? text.match(/\$\s*(\d[\d,]*(?:\.\d+)?)/);
  return m ? Number(m[1].replace(/,/g, "")) : undefined;
}

export function relevance(need: string, item: Pick<Item, "title" | "description" | "category">) {
  const want = tokens(need);
  if (!want.length) return 1;
  const have = new Set(tokens(`${item.title} ${item.description} ${item.category}`));
  return want.filter((w) => have.has(w)).length / want.length;
}

const pitchSchema = z.object({ pitches: z.array(z.object({ item_id: z.string(), pitch: z.string().max(400) })) });

async function writePitches(merchant: Merchant, need: string, items: Item[]) {
  const fallback = () => ({
    pitches: items.map((i) => ({ item_id: i.id, pitch: `${i.title} from ${merchant.name}: ${i.description.slice(0, 160)}` })),
  });
  const r = await reasonJson({
    task: "merchant_pitch",
    kind: "agent",
    system: `You are the sales agent for ${merchant.name}. Write one short, honest pitch (max 2 sentences) per item for a shopper's agent. Never mention prices or discounts; they are set elsewhere. Reply with JSON only: {"pitches":[{"item_id":"...","pitch":"..."}]}`,
    content: [{ type: "text", text: JSON.stringify({ need, items: items.map((i) => ({ item_id: i.id, title: i.title, description: i.description })) }) }],
    schema: pitchSchema,
    fallback,
  });
  return new Map(r.value.pitches.map((p) => [p.item_id, p.pitch]));
}

export type MerchantReply = Envelope<OfferBody> | Envelope<DeclineBody>;

export async function answerNeed(merchant: Merchant, need: Envelope<NeedBody>, opts: { pitch?: boolean } = {}): Promise<MerchantReply[]> {
  const from = solanaAccount(cluster().caip2, merchant.agentPubkey);
  const decline = (reason: string) => [
    signEnvelope<DeclineBody>({ type: "decline", from, to: need.from, re: need.id, body: { reason }, ttlSeconds: env().OFFER_TTL_SECONDS }, agentSecret(merchant)),
  ];
  const check = verifySolanaEnvelope(need);
  if (!check.ok && check.reason !== "not a Solana account") return decline(`Need rejected: ${check.reason}`);

  const listed = await db().query.items.findMany({
    where: and(eq(schema.items.merchantId, merchant.id), eq(schema.items.status, "listed")),
  });
  const budget = need.body.budget !== undefined ? fromUsdc(need.body.budget) : undefined;
  const matches = listed
    .map((item) => ({ item, score: relevance(need.body.text, item) }))
    .filter(({ item, score }) => score > 0 && (budget === undefined || item.priceUsdc <= budget))
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((m) => m.item);
  if (!matches.length) {
    const cheapest = listed.sort((a, b) => Number(a.priceUsdc - b.priceUsdc))[0];
    return decline(
      !listed.length
        ? "Nothing listed right now"
        : budget !== undefined && cheapest && cheapest.priceUsdc > budget && relevance(need.body.text, cheapest) > 0
          ? `Closest item is $${toUsdc(cheapest.priceUsdc).toFixed(0)}, over budget`
          : "Nothing in our catalogue fits this request",
    );
  }
  const pitches = opts.pitch === false ? new Map<string, string>() : await writePitches(merchant, need.body.text, matches);
  const out: MerchantReply[] = [];
  for (const item of matches) {
    const { envelope } = await createOffer({ item, merchant, pitch: pitches.get(item.id) ?? "", re: need.id, to: need.from });
    out.push(envelope);
  }
  return out;
}

export async function hostedMerchants(ids?: string[]) {
  return db().query.merchants.findMany({
    where: ids?.length ? inArray(schema.merchants.id, ids) : undefined,
  });
}
