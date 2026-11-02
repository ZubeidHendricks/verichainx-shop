// Checkout on a real Shopify store through its Checkout MCP (https://shopify.dev/docs/agents/carts-and-checkout/checkout-mcp).
// We open the checkout with the shopper's item, email and address, so they see the delivered price
// (shipping options, tax, automatic discounts) before leaving VeriChainX. The shopper then pays on the
// store's prefilled checkout (Shop Pay or card) at continue_url. Placing the order ourselves needs a
// Shopify token with purchase permission, which agents at the anonymous tier don't get; the merchant
// stays the merchant of record either way.
import { z } from "zod";

import { HttpError } from "../http";
import { formatPrice } from "./shopify-catalog";
import { isPublicHost } from "./shopify-page";

const PROFILE = () => process.env.UCP_AGENT_PROFILE || "https://shopify.dev/ucp/agent-profiles/examples/2026-08-25/valid-with-capabilities.json";

export const addressSchema = z.object({
  first_name: z.string().min(1).max(80),
  last_name: z.string().min(1).max(80),
  street_address: z.string().min(3).max(200),
  extended_address: z.string().max(200).optional(),
  address_locality: z.string().min(1).max(100).describe("City"),
  address_region: z.string().max(100).optional().describe("State or province code, e.g. NY"),
  postal_code: z.string().min(2).max(20),
  address_country: z.string().length(2).describe("ISO country code, e.g. US"),
});
export type ShippingAddress = z.infer<typeof addressSchema>;

// What the shopper chose. Only sent when they chose it; otherwise the store's own defaults apply.
export type ConsentChoice = { marketing?: boolean; share_data?: boolean };

export type StoreCheckoutInput = {
  store_domain: string;
  variant_id: string; // gid://shopify/ProductVariant/<n> or just <n>
  quantity?: number;
  currency?: string;
  email: string;
  address: ShippingAddress;
  consent?: ConsentChoice;
};

export type StoreCheckout = {
  checkout_id: string;
  store_domain: string;
  status: "incomplete" | "requires_escalation" | "ready_for_complete" | string;
  currency: string;
  items: { title: string; quantity: number; price: string }[];
  totals: { subtotal: string; discount: string | null; shipping: string | null; tax: string | null; duty: string | null; total: string; total_minor: number };
  discounts: string[];
  shipping_options: { id: string; title: string; delivery: string | null; price: string; selected: boolean }[];
  payment_options: string[];
  notes: string[];
  continue_url: string;
  expires_at: string | null;
  policies: { type: string; url: string }[];
};

const variantGid = (id: string) => {
  const n = id.match(/^(?:gid:\/\/shopify\/ProductVariant\/)?(\d{1,20})$/)?.[1];
  if (!n) throw new HttpError("variant_id must be a Shopify product variant id");
  return `gid://shopify/ProductVariant/${n}`;
};

function storeHost(domain: string) {
  const host = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!isPublicHost(host)) throw new HttpError("store_domain must be a public store domain, e.g. example.myshopify.com");
  return host;
}

// The store's UCP MCP endpoint, from its /.well-known/ucp profile; Shopify serves it at /api/ucp/mcp.
const endpoints = new Map<string, Promise<string>>();
function endpointFor(host: string, fetcher: typeof fetch) {
  if (!endpoints.has(host)) {
    endpoints.set(
      host,
      fetcher(`https://${host}/.well-known/ucp`, { signal: AbortSignal.timeout(8000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((p) => {
          const svc = (p?.ucp?.services?.["dev.ucp.shopping"] ?? []) as { transport?: string; endpoint?: string }[];
          const url = svc.find((s) => s.transport === "mcp")?.endpoint;
          const u = url ? new URL(url) : null;
          return u && u.protocol === "https:" && isPublicHost(u.hostname) ? u.toString() : `https://${host}/api/ucp/mcp`;
        })
        .catch(() => `https://${host}/api/ucp/mcp`),
    );
    if (endpoints.size > 1000) endpoints.clear();
  }
  return endpoints.get(host)!;
}

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function callStore(host: string, name: string, args: Record<string, unknown>, fetcher: typeof fetch): Promise<Raw> {
  const res = await fetcher(await endpointFor(host, fetcher), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { ...args, meta: { "ucp-agent": { profile: PROFILE() }, ...(args.meta as object) } } } }),
  });
  if (res.status === 429) throw new HttpError(`${host} is busy; try again in ${res.headers.get("retry-after") ?? "30"} seconds`, 429);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new HttpError(`${host} checkout: HTTP ${res.status}`, 502);
  if (data.error) throw new HttpError(`${host} checkout: ${data.error.data ?? data.error.message}`, 502);
  const result = data.result ?? {};
  let body: Raw | null = result.structuredContent ?? null;
  if (!body) {
    try {
      body = JSON.parse(result.content?.[0]?.text ?? "null");
    } catch {
      body = null;
    }
  }
  if (result.isError || !body?.id) {
    const why = (body?.messages as Raw[] | undefined)?.map((m) => m.content).filter(Boolean).join("; ") || result.content?.[0]?.text || "no checkout returned";
    throw new HttpError(`${host} couldn't open a checkout: ${String(why).slice(0, 300)}`, 422);
  }
  return body;
}

const PURPOSES = {
  marketing: ["dev.ucp.consent.marketing", "Marketing communications"],
  share_data: ["dev.ucp.consent.sale_or_sharing", "Sale or sharing of personal data with third parties"],
} as const;

function consentFor(choice: ConsentChoice | undefined) {
  const out: Record<string, { granted: boolean; source: "platform"; description: string }> = {};
  for (const [k, [key, description]] of Object.entries(PURPOSES)) {
    const v = choice?.[k as keyof ConsentChoice];
    if (typeof v === "boolean") out[key] = { granted: v, source: "platform", description };
  }
  return Object.keys(out).length ? out : undefined;
}

// Sends the shopper back to the store tagged as coming from VeriChainX.
function withAttribution(url: string) {
  try {
    const u = new URL(url);
    u.searchParams.set("utm_source", "verichainx");
    u.searchParams.set("utm_medium", "agentic_commerce");
    return u.toString();
  } catch {
    return url;
  }
}

const HANDLERS: Record<string, string> = { "dev.shopify.shop_pay": "Shop Pay", "dev.shopify.card": "Card", "com.google.pay": "Google Pay", "com.apple.pay": "Apple Pay" };

export function summarize(host: string, c: Raw): StoreCheckout {
  const currency = String(c.currency ?? "USD");
  const fmt = (minor: number) => formatPrice(minor, currency);
  const total = (type: string) => (c.totals as Raw[] | undefined)?.find((t) => t.type === type)?.amount as number | undefined;
  const opt = (type: string) => {
    const v = total(type);
    return v === undefined ? null : fmt(Math.abs(v));
  };
  const groups = ((c.fulfillment?.methods ?? []) as Raw[]).flatMap((m) => (m.groups ?? []) as Raw[]);
  return {
    checkout_id: String(c.id),
    store_domain: host,
    status: String(c.status ?? "incomplete"),
    currency,
    items: ((c.line_items ?? []) as Raw[]).map((l) => ({ title: String(l.item?.title ?? "Item"), quantity: Number(l.quantity ?? 1), price: fmt(Number(l.item?.price ?? 0)) })),
    totals: {
      subtotal: fmt(total("subtotal") ?? 0),
      discount: total("discount") ? opt("discount") : null,
      shipping: opt("fulfillment"),
      tax: opt("tax"),
      duty: total("duty") ? opt("duty") : null,
      total: fmt(total("total") ?? 0),
      total_minor: total("total") ?? 0,
    },
    discounts: ((c.discounts?.applied ?? []) as Raw[]).map((d) => String(d.title)).filter(Boolean),
    shipping_options: groups.flatMap((g) =>
      ((g.options ?? []) as Raw[]).map((o) => ({
        id: String(o.id),
        title: String(o.title ?? "Shipping"),
        delivery: (o.description?.plain as string | undefined)?.split("|").pop()?.trim() || null,
        price: fmt(Number((o.totals as Raw[] | undefined)?.find((t) => t.type === "total")?.amount ?? 0)),
        selected: o.id === g.selected_option_id,
      })),
    ),
    payment_options: Object.keys(c.ucp?.payment_handlers ?? {}).map((k) => HANDLERS[k] ?? k),
    notes: ((c.messages ?? []) as Raw[]).map((m) => String(m.content ?? "")).filter(Boolean),
    continue_url: withAttribution(String(c.continue_url ?? `https://${host}/cart`)),
    expires_at: (c.expires_at as string | undefined) ?? null,
    policies: ((c.links ?? []) as Raw[]).map((l) => ({ type: String(l.type), url: String(l.url) })),
  };
}

const destination = (a: ShippingAddress) => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== ""));

export async function startStoreCheckout(input: StoreCheckoutInput, fetcher: typeof fetch = fetch): Promise<StoreCheckout> {
  const host = storeHost(input.store_domain);
  const quantity = Math.min(Math.max(Math.trunc(input.quantity ?? 1), 1), 10);
  const consent = consentFor(input.consent);
  const c = await callStore(
    host,
    "create_checkout",
    {
      checkout: {
        currency: (input.currency ?? "USD").toUpperCase(),
        line_items: [{ quantity, item: { id: variantGid(input.variant_id) } }],
        buyer: { email: input.email, ...(consent ? { consent } : {}) },
        context: { address_country: input.address.address_country.toUpperCase() },
        attribution: { referring_domain: "verichainx", utm_source: "verichainx", utm_medium: "agentic_commerce" },
        fulfillment: { methods: [{ type: "shipping", destinations: [destination({ ...input.address, address_country: input.address.address_country.toUpperCase() })] }] },
      },
    },
    fetcher,
  );
  return summarize(host, c);
}

// Picks another shipping option. update_checkout replaces the whole checkout, so the current state is
// read first and sent back with only the option changed.
export async function chooseStoreShipping(input: { store_domain: string; checkout_id: string; shipping_option_id: string }, fetcher: typeof fetch = fetch): Promise<StoreCheckout> {
  const host = storeHost(input.store_domain);
  if (!/^gid:\/\/shopify\/Checkout\/[\w-]+(\?key=\w+)?$/.test(input.checkout_id)) throw new HttpError("checkout_id must be a Shopify checkout id");
  const c = await callStore(host, "get_checkout", { id: input.checkout_id }, fetcher);
  const methods = ((c.fulfillment?.methods ?? []) as Raw[]).map((m) => ({
    type: m.type,
    // Same destination ids, so the store keeps its delivery groups and option ids.
    destinations: m.destinations ?? [],
    selected_destination_id: m.selected_destination_id,
    groups: ((m.groups ?? []) as Raw[]).map((g) => ({
      id: g.id,
      selected_option_id: ((g.options ?? []) as Raw[]).some((o) => o.id === input.shipping_option_id) ? input.shipping_option_id : g.selected_option_id,
    })),
  }));
  if (!methods.some((m) => m.groups.some((g) => g.selected_option_id === input.shipping_option_id))) throw new HttpError("That shipping option isn't offered for this checkout");
  const u = await callStore(
    host,
    "update_checkout",
    {
      id: input.checkout_id,
      checkout: {
        currency: c.currency,
        ...(c.context ? { context: c.context } : {}),
        line_items: ((c.line_items ?? []) as Raw[]).map((l) => ({ quantity: l.quantity, item: { id: l.item.id } })),
        buyer: c.buyer,
        fulfillment: { methods },
      },
    },
    fetcher,
  );
  return summarize(host, u);
}
