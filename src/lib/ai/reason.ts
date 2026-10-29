import { generateText, type ModelMessage } from "ai";
import { gte, sql } from "drizzle-orm";
import type { z } from "zod";

import { db, schema } from "@/db";
import { env } from "../env";
import { costUsd, modelChain, resolveModel } from "./models";

export function extractJson(text: string): unknown {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : cleaned;
  const start = candidate.search(/[[{]/);
  if (start < 0) return null;
  for (let end = candidate.length; end > start; end--) {
    const ch = candidate[end - 1];
    if (ch !== "}" && ch !== "]") continue;
    try {
      return JSON.parse(candidate.slice(start, end));
    } catch {}
  }
  return null;
}

// Budget guard (§8.3): total spend and today's spend, from every recorded model call.
export async function budgetLeft() {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const sum = sql<string>`coalesce(sum(${schema.agentRuns.costUsd}), 0)`;
  const [[total], [today]] = await Promise.all([
    db().select({ v: sum }).from(schema.agentRuns),
    db().select({ v: sum }).from(schema.agentRuns).where(gte(schema.agentRuns.createdAt, since)),
  ]);
  return Math.min(env().AI_BUDGET_USD - Number(total.v), env().AI_DAILY_LIMIT_USD - Number(today.v));
}

export async function recordUsage(task: string, model: string, tokensIn: number, tokensOut: number, extra?: {
  steps?: unknown;
  result?: unknown;
}) {
  const [row] = await db()
    .insert(schema.agentRuns)
    .values({
      query: task,
      engine: model,
      tokensIn,
      tokensOut,
      costUsd: costUsd(model, tokensIn, tokensOut).toFixed(6),
      steps: extra?.steps ?? [],
      result: extra?.result ?? null,
    })
    .returning({ id: schema.agentRuns.id });
  return row.id;
}

// Some models cap images per request (Groq's Qwen takes 3); extra images are dropped, last first.
const MAX_IMAGES: Record<string, number> = { "groq/qwen/qwen3.8-27b": 3 };

function limitImages<C>(content: C, model: string): C {
  const max = MAX_IMAGES[model];
  if (!max || !Array.isArray(content)) return content;
  let seen = 0;
  return content.filter((p: { type?: string }) => p.type !== "file" || ++seen <= max) as C;
}

export type Reasoned<T> = { value: T; model: string; fallbackUsed: boolean };

// One structured call through the model chain (primary, then fallback). Never throws: if no model
// answers with valid JSON, returns the rule-based fallback and says so.
export async function reasonJson<T>(opts: {
  task: string;
  kind: "agent" | "vision";
  system: string;
  content: Exclude<ModelMessage, { role: "system" }>["content"];
  schema: z.ZodType<T>;
  fallback: () => T;
}): Promise<Reasoned<T>> {
  const chain = modelChain(opts.kind);
  if (chain.length && (await budgetLeft()) > 0) {
    for (const id of chain) {
      try {
        const r = await generateText({
          model: resolveModel(id),
          system: opts.system,
          messages: [{ role: "user", content: limitImages(opts.content, id) } as ModelMessage],
          maxRetries: 1,
          abortSignal: AbortSignal.timeout(90_000),
        });
        await recordUsage(opts.task, id, r.totalUsage.inputTokens ?? 0, r.totalUsage.outputTokens ?? 0);
        const parsed = opts.schema.safeParse(extractJson(r.text));
        if (parsed.success) return { value: parsed.data, model: id, fallbackUsed: false };
      } catch (err) {
        console.warn(`[ai] ${opts.task} via ${id} failed: ${(err as Error).message.slice(0, 200)}`);
      }
    }
  }
  return { value: opts.fallback(), model: "rules", fallbackUsed: true };
}
