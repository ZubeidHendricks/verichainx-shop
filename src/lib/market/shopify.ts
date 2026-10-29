// Shopify partner app (§11.3): OAuth install, HMAC checks, products, and the orders/paid webhook.
import { and, eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { decryptSecret, encryptSecret, hmacHex, safeEqual } from "../crypto";
import { appUrl, env } from "../env";
import { createHmac } from "node:crypto";
import { createClaim } from "./claims";
import { createMerchant, type Merchant } from "./merchants";
import { consumeNonce, issueNonce } from "../session";

export const SCOPES = "read_products,read_orders";
const API_VERSION = "2026-07";

export const validShop = (shop: string) => /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop);

function credentials() {
  const { SHOPIFY_API_KEY: key, SHOPIFY_API_SECRET: secret } = env();
  if (!key || !secret) throw new Error("Shopify app is not configured (SHOPIFY_API_KEY / SHOPIFY_API_SECRET)");
  return { key, secret };
}

// OAuth query HMAC: hex SHA-256 over the sorted query without hmac/signature.
export function verifyOAuthHmac(params: URLSearchParams, secret: string) {
  const mac = params.get("hmac");
  if (!mac) return false;
  const message = [...params.entries()]
    .filter(([k]) => k !== "hmac" && k !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  return safeEqual(hmacHex(secret, message), mac);
}

// Webhook HMAC: base64 SHA-256 over the raw body.
export function verifyWebhookHmac(raw: string | Buffer, header: string | null, secret: string) {
  if (!header) return false;
  return safeEqual(createHmac("sha256", secret).update(raw).digest("base64"), header);
}

export async function installUrl(shop: string) {
  if (!validShop(shop)) throw new Error("Enter your store as name.myshopify.com");
  const { key } = credentials();
  const state = await issueNonce("shopify-oauth", { shop });
  const u = new URL(`https://${shop}/admin/oauth/authorize`);
  u.searchParams.set("client_id", key);
  u.searchParams.set("scope", SCOPES);
  u.searchParams.set("redirect_uri", appUrl("/auth/callback"));
  u.searchParams.set("state", state);
  return u.toString();
}

async function adminGraphql<T>(shop: string, token: string, query: string, variables?: unknown): Promise<T> {
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Shopify ${res.status}`);
  const j = await res.json();
  if (j.errors) throw new Error(`Shopify: ${JSON.stringify(j.errors).slice(0, 200)}`);
  return j.data as T;
}

export async function completeInstall(params: URLSearchParams): Promise<Merchant> {
  const { key, secret } = credentials();
  if (!verifyOAuthHmac(params, secret)) throw new Error("OAuth HMAC check failed");
  const shop = params.get("shop") ?? "";
  if (!validShop(shop)) throw new Error("Invalid shop");
  const state = await consumeNonce(params.get("state") ?? "", "shopify-oauth");
  if (!state || (state.data as { shop: string }).shop !== shop) throw new Error("OAuth state is invalid or already used");

  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: key, client_secret: secret, code: params.get("code") }),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${res.status}`);
  const { access_token: token } = (await res.json()) as { access_token: string };

  const existing = await db().query.merchants.findFirst({ where: eq(schema.merchants.shopifyShop, shop) });
  let merchant: Merchant;
  if (existing) {
    [merchant] = await db().update(schema.merchants).set({ shopifyTokenEnc: encryptSecret(Buffer.from(token)) }).where(eq(schema.merchants.id, existing.id)).returning();
  } else {
    const info = await adminGraphql<{ shop: { name: string; primaryDomain: { host: string } } }>(shop, token, `{ shop { name primaryDomain { host } } }`).catch(() => null);
    // Installing the app proves control of the store, so its domain counts as verified.
    merchant = await createMerchant({ name: info?.shop.name ?? shop.replace(".myshopify.com", ""), domain: info?.shop.primaryDomain.host ?? shop, shopifyShop: shop, domainVerified: true });
    [merchant] = await db().update(schema.merchants).set({ shopifyTokenEnc: encryptSecret(Buffer.from(token)) }).where(eq(schema.merchants.id, merchant.id)).returning();
  }
  await adminGraphql(shop, token, `mutation($url: URL!) { webhookSubscriptionCreate(topic: ORDERS_PAID, webhookSubscription: { uri: $url, format: JSON }) { userErrors { message } } }`, {
    url: appUrl("/shopify/webhooks/orders-paid"),
  }).catch((err) => console.warn("[shopify] webhook subscription:", err.message));
  return merchant;
}

export type ShopifyProduct = { id: string; legacyId: string; title: string; description: string; price: string; images: string[]; productType: string };

export async function listProducts(m: Merchant): Promise<ShopifyProduct[]> {
  if (!m.shopifyShop || !m.shopifyTokenEnc) return [];
  const token = Buffer.from(decryptSecret(m.shopifyTokenEnc)).toString();
  const data = await adminGraphql<{ products: { nodes: { id: string; legacyResourceId: string; title: string; description: string; productType: string; images: { nodes: { url: string }[] }; variants: { nodes: { price: string }[] } }[] } }>(
    m.shopifyShop,
    token,
    `{ products(first: 30, sortKey: UPDATED_AT, reverse: true) { nodes { id legacyResourceId title description productType images(first: 4) { nodes { url } } variants(first: 1) { nodes { price } } } } }`,
  );
  return data.products.nodes.map((p) => ({
    id: p.id,
    legacyId: p.legacyResourceId,
    title: p.title,
    description: p.description,
    productType: p.productType,
    price: p.variants.nodes[0]?.price ?? "0",
    images: p.images.nodes.map((i) => i.url),
  }));
}

type PaidOrder = { id: number | string; email?: string; contact_email?: string; customer?: { email?: string }; line_items: { product_id: number | string | null }[] };

// orders/paid: one claim per registered line item (§11.3). Idempotent across webhook retries.
export async function handleOrderPaid(shop: string, order: PaidOrder) {
  const merchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.shopifyShop, shop) });
  if (!merchant) return [];
  const email = order.email ?? order.contact_email ?? order.customer?.email;
  if (!email) return [];
  const claims = [];
  for (const li of order.line_items ?? []) {
    if (!li.product_id) continue;
    const item = await db().query.items.findFirst({
      where: and(eq(schema.items.merchantId, merchant.id), eq(schema.items.shopifyProductId, String(li.product_id)), eq(schema.items.status, "listed")),
    });
    if (!item) continue;
    const claim = await createClaim({ item, merchant, shopifyOrderId: String(order.id), email });
    if (claim) claims.push(claim);
  }
  return claims;
}
