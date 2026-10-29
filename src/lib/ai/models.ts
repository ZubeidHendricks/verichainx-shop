import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

import { env } from "../env";

export const META_API_BASE = "https://api.meta.ai/v1";

// Model ids (§8.3):
//   "meta/<model>"  Meta Model API (Muse Spark), the same API GlobalChain Muse uses
//   "groq/<model>"  Groq (its own ids contain slashes, e.g. groq/openai/gpt-oss-120b)
//   anything else   Vercel AI Gateway, e.g. "anthropic/claude-sonnet-5-5"
export function resolveModel(id: string): LanguageModel {
  if (id.startsWith("meta/")) {
    const apiKey = env().META_API_KEY;
    if (!apiKey) throw new Error(`${id} needs META_API_KEY`);
    return createOpenAICompatible({ name: "meta", baseURL: META_API_BASE, apiKey })(id.slice(5));
  }
  if (id.startsWith("groq/")) {
    const apiKey = env().GROQ_API_KEY;
    if (!apiKey) throw new Error(`${id} needs GROQ_API_KEY`);
    return createGroq({ apiKey })(id.slice(5));
  }
  return id;
}

export function modelAvailable(id: string) {
  if (id.startsWith("meta/")) return Boolean(env().META_API_KEY);
  if (id.startsWith("groq/")) return Boolean(env().GROQ_API_KEY);
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
}

// Primary then fallback, skipping any without credentials.
export function modelChain(kind: "agent" | "vision"): string[] {
  const e = env();
  const ids = kind === "agent" ? [e.AI_MODEL, e.AI_FALLBACK_MODEL] : [e.AI_VISION_MODEL, e.AI_VISION_FALLBACK_MODEL];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))].filter(modelAvailable);
}

// USD per million tokens, for the budget counter (§8.3). Estimates; override with AI_PRICES as JSON.
const DEFAULT_PRICES: Record<string, [number, number]> = {
  "groq/openai/gpt-oss-120b": [0.15, 0.6],
  "groq/openai/gpt-oss-20b": [0.075, 0.3],
  "groq/qwen/qwen3.8-27b": [0.3, 0.9],
  "meta/muse-spark-1.3": [1, 4],
  "anthropic/claude-sonnet-5-5": [3, 15],
};

export function costUsd(model: string, tokensIn: number, tokensOut: number) {
  let prices = DEFAULT_PRICES;
  try {
    if (process.env.AI_PRICES) prices = { ...prices, ...JSON.parse(process.env.AI_PRICES) };
  } catch {}
  const [pin, pout] = prices[model] ?? [3, 15];
  return (tokensIn * pin + tokensOut * pout) / 1_000_000;
}
