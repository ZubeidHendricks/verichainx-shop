// Data model from SOLANA_APP_PLAN.md §12, plus the columns the flows need (service-held keys,
// resale offers, single-use nonces and a dev mail outbox).
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const itemStatus = pgEnum("item_status", ["draft", "listed", "sold", "delisted"]);
export const orderStatus = pgEnum("order_status", [
  "pending",
  "paid",
  "shipped",
  "delivered",
  "failed",
  // A completed sale given back: the money refunded and the ownership record returned to the maker.
  "refunded",
]);
export const offerKind = pgEnum("offer_kind", ["primary", "resale"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const usdc = (name: string) => bigint(name, { mode: "bigint" });

export type FingerprintMark = {
  id: string; // R1, R2, ...
  name: string;
  samPrompt: string;
  why: string;
  photo: number;
  box: { x1: number; y1: number; x2: number; y2: number };
  crop: string; // URL
  cropSha256: string;
};

export type Fingerprint = {
  marks: FingerprintMark[];
  photoSha256: string[];
  engine: { features: string; segmentation: string };
  fallbackUsed: boolean;
};

export type OrderEvent = { s: string; at: string; sig?: string; note?: string; payer?: string };

export const merchants = pgTable("merchants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  domain: text("domain").unique(),
  domainToken: text("domain_token"),
  domainVerifiedAt: timestamp("domain_verified_at", { withTimezone: true }),
  // Where USDC goes. Defaults to the vault when the merchant has no wallet of their own.
  payoutWallet: text("payout_wallet"),
  // Service-held wallet that holds the merchant's assets (§7.5, devnet only).
  vaultWallet: text("vault_wallet").notNull(),
  vaultSecretEnc: text("vault_secret_enc").notNull(),
  agentPubkey: text("agent_pubkey").notNull(),
  agentSecretEnc: text("agent_secret_enc"),
  // Set when the merchant hosts its own agent at the §8.2 endpoint shape.
  agentEndpoint: text("agent_endpoint"),
  categories: text("categories").array().notNull().default([]),
  collectionAsset: text("collection_asset"),
  shopifyShop: text("shopify_shop").unique(),
  shopifyTokenEnc: text("shopify_token_enc"),
  ownerWallet: text("owner_wallet").unique(),
  // Sellers who sign in by email instead of a wallet. Only the hash of the address is kept.
  ownerEmailHash: text("owner_email_hash").unique(),
  // Stripe Connect account card payments are paid out to, and whether Stripe lets it take charges yet.
  stripeAccountId: text("stripe_account_id").unique(),
  stripeChargesEnabled: boolean("stripe_charges_enabled").notNull().default(false),
  createdAt: createdAt(),
});

// A wallet VeriChainX holds for a shopper, keyed by the hash of their order email, so a buyer owns
// their NFTs without a crypto wallet. They see them by signing in with that email and can move any
// of them to a wallet of their own.
export const holders = pgTable("holders", {
  id: uuid("id").primaryKey().defaultRandom(),
  emailHash: text("email_hash").notNull().unique(),
  wallet: text("wallet").notNull().unique(),
  secretEnc: text("secret_enc").notNull(),
  createdAt: createdAt(),
});

export const items = pgTable(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    // Not unique: a copied listing can point at another merchant's asset, which is what §5.6 catches.
    asset: text("asset"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    category: text("category").notNull().default("general"),
    // USDC base units (6 decimals), so prices never go through floats.
    priceUsdc: usdc("price_usdc").notNull(),
    photos: text("photos").array().notNull().default([]),
    fingerprint: jsonb("fingerprint").$type<Fingerprint>(),
    registrationHash: text("registration_hash"),
    originSig: text("origin_sig"),
    metadataUri: text("metadata_uri"),
    shopifyProductId: text("shopify_product_id"),
    status: itemStatus("status").notNull().default("draft"),
    // Units minted when a certified product sells: the certificate, the unit's number, and the order
    // line it was minted for (unique, so a retried webhook can't mint twice).
    certificateId: uuid("certificate_id").references(() => certificates.id),
    serial: integer("serial"),
    unitRef: text("unit_ref").unique(),
    // Set while the NFT sits in a wallet VeriChainX holds for its buyer; cleared when they move it out.
    heldFor: uuid("held_for").references(() => holders.id),
    createdAt: createdAt(),
  },
  (t) => [index("items_merchant_idx").on(t.merchantId), index("items_asset_idx").on(t.asset)],
);

// A member's product variant as the certification agent judged it: certified (each sale mints the buyer an
// ownership NFT) or not eligible, with the reasons. One per variant; the barcode is a normalised GTIN-14.
export const certificates = pgTable(
  "certificates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    shopifyProductId: text("shopify_product_id").notNull(),
    shopifyVariantId: text("shopify_variant_id").notNull(),
    barcode: text("barcode"),
    gtin: text("gtin"),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    description: text("description").notNull().default(""),
    category: text("category").notNull().default("general"),
    priceUsdc: usdc("price_usdc").notNull(),
    photos: text("photos").array().notNull().default([]),
    status: text("status").notNull(), // certified | not_eligible
    reasons: text("reasons").array().notNull().default([]),
    evidence: jsonb("evidence").notNull().default([]),
    fingerprint: jsonb("fingerprint").$type<Fingerprint>(),
    // Hash of what was judged, so an unchanged product isn't re-checked; and the anchored record.
    inputHash: text("input_hash").notNull(),
    recordHash: text("record_hash"),
    recordSig: text("record_sig"),
    unitsMinted: integer("units_minted").notNull().default(0),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("certificates_variant_idx").on(t.merchantId, t.shopifyVariantId), index("certificates_gtin_idx").on(t.gtin)],
);

export const offers = pgTable(
  "offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    // Null for a resale by a wallet that isn't a merchant.
    merchantId: uuid("merchant_id").references(() => merchants.id),
    kind: offerKind("kind").notNull().default("primary"),
    sellerWallet: text("seller_wallet").notNull(),
    asset: text("asset").notNull(),
    priceUsdc: usdc("price_usdc").notNull(),
    photos: text("photos").array().notNull().default([]),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    envelope: jsonb("envelope").notNull(),
    sig: text("sig").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("offers_item_idx").on(t.itemId), index("offers_asset_idx").on(t.asset)],
);

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  offerId: uuid("offer_id")
    .notNull()
    .references(() => offers.id),
  buyerWallet: text("buyer_wallet").notNull(),
  sellerWallet: text("seller_wallet").notNull(),
  asset: text("asset").notNull(),
  amountUsdc: usdc("amount_usdc").notNull(),
  feeUsdc: usdc("fee_usdc").notNull(),
  // Solana Pay reference key, used by the indexer to find the transaction (§11.1).
  reference: text("reference").notNull().unique(),
  txSig: text("tx_sig").unique(),
  status: orderStatus("status").notNull().default("pending"),
  events: jsonb("events").$type<OrderEvent[]>().notNull().default([]),
  // "card" orders are paid through Stripe; the NFT goes to the wallet held for the buyer's email.
  payment: text("payment").notNull().default("usdc"),
  stripePaymentIntent: text("stripe_payment_intent").unique(),
  buyerEmailHash: text("buyer_email_hash"),
  createdAt: createdAt(),
});

export const claims = pgTable("claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemId: uuid("item_id")
    .notNull()
    .references(() => items.id),
  asset: text("asset").notNull(),
  shopifyOrderId: text("shopify_order_id").notNull(),
  emailHash: text("email_hash").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  // Set when a claim transaction is prepared; it stays bound to that wallet.
  claimedBy: text("claimed_by"),
  txSig: text("tx_sig"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("claims_order_item_idx").on(t.shopifyOrderId, t.itemId)]);

export const agentRuns = pgTable("agent_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  query: text("query").notNull(),
  engine: text("engine").notNull(),
  steps: jsonb("steps").notNull().default([]),
  result: jsonb("result"),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  createdAt: createdAt(),
});

// Memo-anchored records and their full JSON (§7.3). `sig` is the memo transaction signature.
export const records = pgTable("records", {
  sig: text("sig").primaryKey(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  hash: text("hash").notNull(),
  createdAt: createdAt(),
});

// Single-use values: SIWS nonces and Shopify OAuth state (§15).
export const nonces = pgTable("nonces", {
  value: text("value").primaryKey(),
  purpose: text("purpose").notNull(),
  data: jsonb("data"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

// Mail that was sent, or would have been without RESEND_API_KEY. Lets devnet demos read claim codes.
export const outbox = pgTable("outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  delivered: integer("delivered").notNull().default(0),
  createdAt: createdAt(),
});

// Cached photo comparisons (listing photos vs origin fingerprint), keyed by a hash of both.
export const photoChecks = pgTable("photo_checks", {
  key: text("key").primaryKey(),
  result: jsonb("result").notNull(),
  createdAt: createdAt(),
});

// Resale listings by any NFT owner (§5.7). Active while the owner still holds the NFT with our delegate.
export const resaleListings = pgTable("resale_listings", {
  id: uuid("id").primaryKey().defaultRandom(),
  asset: text("asset").notNull(),
  sellerWallet: text("seller_wallet").notNull(),
  priceUsdc: usdc("price_usdc").notNull(),
  listingSig: text("listing_sig"),
  active: integer("active").notNull().default(1),
  createdAt: createdAt(),
}, (t) => [index("resale_asset_idx").on(t.asset)]);

// Developer API keys for the MCP server (§ verification API). Only a hash of the key is stored.
// 100 free checks a calendar month, then prepaid USDC credit at a fixed price per check.
export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  contact: text("contact"),
  prefix: text("prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  balanceUsdc: usdc("balance_usdc").notNull().default(sql`0`),
  freeMonth: text("free_month").notNull().default(""),
  freeUsed: integer("free_used").notNull().default(0),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// One row per billable call: free (counted against the month) or paid from the balance.
export const apiUsage = pgTable("api_usage", {
  id: uuid("id").primaryKey().defaultRandom(),
  keyId: uuid("key_id").notNull().references(() => apiKeys.id),
  tool: text("tool").notNull(),
  costUsdc: usdc("cost_usdc").notNull(),
  createdAt: createdAt(),
}, (t) => [index("api_usage_key_idx").on(t.keyId, t.createdAt)]);

// USDC top-ups, found on chain by their Solana Pay reference like orders are.
export const apiTopups = pgTable("api_topups", {
  id: uuid("id").primaryKey().defaultRandom(),
  keyId: uuid("key_id").notNull().references(() => apiKeys.id),
  amountUsdc: usdc("amount_usdc").notNull(),
  reference: text("reference").notNull().unique(),
  txSig: text("tx_sig").unique(),
  status: text("status").notNull().default("pending"),
  createdAt: createdAt(),
});

// AI usage limits (src/lib/limits). One row per who × what × period: `subject` is "plus:<Apple original
// transaction id>", "device:<id>" or "ip:<address>"; `period` is e.g. "2026-12", "2026-W51", "2026-12-18"
// or "trial". The row is incremented only while under the limit, so the count never passes it.
export const usageCounters = pgTable("usage_counters", {
  subject: text("subject").notNull(),
  kind: text("kind").notNull(),
  period: text("period").notNull(),
  count: integer("count").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.subject, t.kind, t.period] })]);
