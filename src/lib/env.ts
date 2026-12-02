import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { z } from "zod";

import { CLUSTERS, type Cluster } from "./solana/cluster";

const base58Key = z.string().refine((s) => {
  try {
    return bs58.decode(s).length === 64;
  } catch {
    return false;
  }
}, "must be a base58 64-byte secret key");

const hex32 = z.string().regex(/^[0-9a-f]{64}$/i, "must be 32 bytes of hex");

const schema = z.object({
  SOLANA_CLUSTER: z.enum(["devnet", "mainnet"]).default("devnet"),
  HELIUS_API_KEY: z.string().optional(),
  SOLANA_RPC_URL: z.url().optional(),
  FEE_PAYER_SECRET: base58Key,
  SETTLEMENT_SECRET: base58Key,
  ANCHORING_SECRET: base58Key,
  TREASURY_PUBKEY: z.string().min(32),
  USDC_MINT: z.string().optional(),
  PROTOCOL_FEE_BPS: z.coerce.number().int().min(0).max(1000).default(100),
  OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  // Encrypts service-held merchant keys (vaults, agent keys) and signs session cookies.
  VAULT_ENCRYPTION_KEY: hex32,
  SESSION_SECRET: hex32,
  DATABASE_URL: z.string().min(1),
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  // Unset on Vercel: the deployment's own URL is used.
  APP_URL: z.url().optional(),
  AI_MODEL: z.string().default("meta/muse-spark-1.3"),
  AI_FALLBACK_MODEL: z.string().optional(),
  AI_VISION_MODEL: z.string().default("meta/muse-spark-1.3"),
  AI_VISION_FALLBACK_MODEL: z.string().optional(),
  SAM_MODEL: z.string().default("sam-3.1"),
  META_API_KEY: z.string().optional(),
  // "llm" uses AI_MODEL; "scripted" runs the same tools in a fixed order with no model.
  AGENT_ENGINE: z.enum(["llm", "scripted"]).default("llm"),
  GROQ_API_KEY: z.string().optional(),
  AI_BUDGET_USD: z.coerce.number().positive().default(40),
  AI_DAILY_LIMIT_USD: z.coerce.number().positive().default(5),
  // Other apps speaking the vcx-agent/1 envelope (§10), comma-separated base URLs.
  VCX_PEERS: z.string().default(""),
  SHOPIFY_API_KEY: z.string().optional(),
  SHOPIFY_API_SECRET: z.string().optional(),
  // Card payments (Stripe Connect). Unset: card payment is offered nowhere.
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().default("VeriChainX <onboarding@resend.dev>"),
});

export type Env = z.infer<typeof schema>;

let parsed: Env | undefined;

// Validated on first use, not at import, so `next build` works without secrets.
export function env(): Env {
  parsed ??= schema.parse(process.env);
  return parsed;
}

export function cluster() {
  const name: Cluster = env().SOLANA_CLUSTER;
  return { name, ...CLUSTERS[name] };
}

export const isDevnet = () => env().SOLANA_CLUSTER === "devnet";

export function rpcUrl() {
  const e = env();
  if (e.SOLANA_RPC_URL) return e.SOLANA_RPC_URL;
  const c = cluster();
  return e.HELIUS_API_KEY ? c.heliusRpc(e.HELIUS_API_KEY) : c.publicRpc;
}

export function usdcMint() {
  const mint = env().USDC_MINT ?? cluster().usdcMint;
  if (!mint) throw new Error("USDC_MINT is not set (run `npm run setup:devnet`)");
  return new PublicKey(mint);
}

export const treasury = () => new PublicKey(env().TREASURY_PUBKEY);

export function baseUrl(): string {
  if (env().APP_URL) return env().APP_URL!;
  const host = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return host ? `https://${host}` : "http://localhost:3000";
}

export function appUrl(path = ""): string {
  return new URL(path, baseUrl()).toString();
}

// Service keys from §7.5. On mainnet these move to KMS.
const keypairs = new Map<string, Keypair>();

function keypairFor(name: "FEE_PAYER_SECRET" | "SETTLEMENT_SECRET" | "ANCHORING_SECRET") {
  let kp = keypairs.get(name);
  if (!kp) {
    kp = Keypair.fromSecretKey(bs58.decode(env()[name]));
    keypairs.set(name, kp);
  }
  return kp;
}

export const feePayer = () => keypairFor("FEE_PAYER_SECRET");
export const settlementKey = () => keypairFor("SETTLEMENT_SECRET");
export const anchoringKey = () => keypairFor("ANCHORING_SECRET");
