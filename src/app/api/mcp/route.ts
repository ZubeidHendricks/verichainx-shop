// VeriChainX as an MCP server, for other developers' shopping agents. Streamable HTTP at /api/mcp.
// The same checks and scorecards our own agent uses; labels are computed in code, and nothing here can
// move funds (purchases are links the shopper signs in their own wallet or a store's own checkout).
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { z } from "zod";

import { findVerified, purchaseLinks, type RankedOffer, type StoreOffer } from "@/lib/agent/buyer";
import { verifySolanaEnvelope, type Envelope } from "@/lib/agent/envelope";
import { cluster } from "@/lib/env";
import { clientIp, jsonSafe, rateLimit } from "@/lib/http";
import { fromUsdc } from "@/lib/money";
import { confirmOrder, preparePurchase, sendSignedPurchase } from "@/lib/market/purchase";
import { accountFor, chargeCheck, FREE_CHECKS, keyFromToken, prepareTopup } from "@/lib/market/api-keys";
import { formatPrice } from "@/lib/market/shopify-catalog";
import { addressSchema, chooseStoreShipping, startStoreCheckout } from "@/lib/market/shopify-checkout";
import { productFromUrl } from "@/lib/market/shopify-page";
import { merchantByAgentKey, serviceAgentPubkey } from "@/lib/market/merchants";
import { verifyAsset } from "@/lib/verify/asset";
import { storeScorecard, type Scorecard } from "@/lib/verify/scorecard";
import { checkStore } from "@/lib/verify/store";

export const maxDuration = 300;

const scores = (c: Scorecard) => ({ overall: c.overall, grade: c.grade, ...Object.fromEntries(c.rows.map((r) => [r.key, { score: r.score, note: r.note }])) });

const makerView = (o: RankedOffer) => ({
  rank: o.rank,
  source: "verichainx_maker",
  offer_id: o.offer.offer_id,
  title: o.offer.title,
  seller: o.offer.seller.name,
  seller_domain: o.offer.seller.domain,
  price: `${o.offer.price} USDC`,
  label: o.recommendation,
  reason: o.reason,
  scorecard: scores(o.scorecard),
  evidence: o.verification?.evidence.map((e) => ({ id: e.id, ok: e.ok, text: e.text, source: e.source })) ?? [],
  ownership_nft: o.offer.asset,
  buy: o.recommendation === "recommended" || o.recommendation === "caution" ? "call prepare_purchase with offer_id" : "blocked",
});

const storeView = (s: StoreOffer) => ({
  rank: s.rank,
  source: "shopify_store",
  title: s.title,
  variant: s.variant_title,
  store: s.store.public_domain,
  price: formatPrice(s.price_minor, s.currency),
  label: s.recommendation,
  reason: s.reason,
  dropship: s.check.dropship.level,
  scorecard: scores(s.scorecard),
  evidence: s.check.evidence.map((e) => ({ id: e.id, ok: e.ok, text: e.text, source: e.source })),
  product_url: s.url,
  variant_id: s.variant_id,
  checkout_url: s.recommendation === "avoid" ? null : s.checkout_url,
  buy: s.recommendation === "avoid" ? "blocked" : "call start_store_checkout with product_url and variant_id for the delivered price and a prefilled checkout",
  note: s.check.certified
    ? "Paid by the shopper on the store's own checkout (Shop Pay or card). Certified by VeriChainX: each unit is registered to the buyer's order email as an ownership NFT that VeriChainX holds for them; the shopper needs no wallet."
    : "Paid by the shopper on the store's own checkout (Shop Pay or card); no ownership NFT.",
});

// Who is calling: an API key (metered) or an anonymous IP (a few free searches an hour).
type Caller = { keyId: string } | { ip: string };
type Extra = { http?: { authInfo?: { extra?: Record<string, unknown> } } };
const callerOf = (extra: Extra) => extra.http?.authInfo?.extra?.caller as Caller;
const tokenOf = (extra: Extra) => String(extra.http?.authInfo?.extra?.token ?? "");

// Searches and page checks are the billable verification calls; lookups, purchases and order
// tracking are free (sales already pay the 1% fee).
async function bill(extra: Extra, tool: string): Promise<string | null> {
  const caller = callerOf(extra);
  try {
    if ("keyId" in caller) await chargeCheck(caller.keyId, tool);
    else rateLimit(`mcp-anon:${caller.ip}`, 5, 3_600_000);
    return null;
  } catch (err) {
    if ((err as { status?: number }).status === 429) {
      return `Without an API key you get 5 searches or page checks an hour. Get a free key (${FREE_CHECKS} checks a month) at /developers and send it as 'Authorization: Bearer <key>'.`;
    }
    return (err as Error).message;
  }
}

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(jsonSafe(v)) }] });
const fail = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "find_products",
      {
        title: "Find verified products",
        description:
          "Search VeriChainX makers (items with an ownership NFT on Solana, paid in USDC) and real Shopify stores. Every result is checked (seller identity, NFT ownership, origin record; or store domain age, refund policy, reviews, replica wording and dropship signs) and comes with a label (recommended, caution, avoid) and a 0-100 scorecard: authentic, seller, quality, value, delivery. Takes 20-60 seconds.",
        inputSchema: z.object({
          query: z.string().min(2).max(200).describe("What the shopper wants, e.g. 'black tracksuit'"),
          max_price_usd: z.number().positive().optional(),
          ships_to: z.string().length(2).optional().describe("ISO country code, e.g. US, ZA"),
          size: z.string().max(10).optional(),
        }),
      },
      async ({ query, max_price_usd, ships_to, size }, extra) => {
        const refused = await bill(extra, "find_products");
        if (refused) return fail(refused);
        const r = await findVerified({ item: query, budget_usd: max_price_usd, ships_to: ships_to?.toUpperCase(), size });
        return json({ makers: r.offers.map(makerView), stores: r.stores.map(storeView), declines: r.declines });
      },
    );

    server.registerTool(
      "check_product_page",
      {
        title: "Check a Shopify product page",
        description:
          "Check any Shopify product link before buying: store domain age, own domain, refund policy, reviews, replica and brand-copy wording, and dropship signs (supplier apps, 'Ships From' options, overseas or slow shipping). Returns a label and a scorecard.",
        inputSchema: z.object({ url: z.string().url().describe("https://<store>/products/<handle>") }),
      },
      async ({ url }, extra) => {
        const refused = await bill(extra, "check_product_page");
        if (refused) return fail(refused);
        try {
          const p = await productFromUrl(url);
          const c = await checkStore(p);
          const card = storeScorecard(p, c, []);
          return json(storeView({ ...p, check: c, recommendation: c.recommendation, reason: c.reasons.join("; "), rank: 1, scorecard: card }));
        } catch (err) {
          return fail((err as Error).message);
        }
      },
    );

    server.registerTool(
      "verify_item",
      {
        title: "Verify a VeriChainX item",
        description: "Look up an item by its Solana NFT (asset) address: current owner, maker, origin record and whether its anchored hash recomputes.",
        inputSchema: z.object({ asset: z.string().min(32).max(44) }),
      },
      async ({ asset }) => {
        const r = await verifyAsset(asset);
        return r ? json(r) : fail("No VeriChainX item with that asset address");
      },
    );

    server.registerTool(
      "verify_offer_signature",
      {
        title: "Verify a signed offer",
        description: "Check a VeriChainX offer envelope's signature and whether the signer is a registered merchant agent.",
        inputSchema: z.object({ envelope: z.record(z.string(), z.unknown()) }),
      },
      async ({ envelope }) => {
        const r = verifySolanaEnvelope(envelope as unknown as Envelope);
        const registered = r.ok && r.signer ? r.signer === serviceAgentPubkey() || Boolean(await merchantByAgentKey(r.signer)) : false;
        return json({ ok: r.ok, reason: r.reason, signer: r.signer, registered });
      },
    );

    server.registerTool(
      "prepare_purchase",
      {
        title: "Prepare a purchase",
        description:
          "For a VeriChainX maker offer that still passes the checks: returns a payment link and a Solana Action (Blink). The shopper signs one transaction in their own wallet that pays the seller in USDC and moves the ownership NFT to them. Refuses offers labelled avoid.",
        inputSchema: z.object({ offer_id: z.string().min(4).max(100) }),
      },
      async ({ offer_id }) => {
        const r = await purchaseLinks(offer_id);
        return "error" in r ? fail(r.error!) : json(r);
      },
    );

    server.registerTool(
      "buy_with_agent_wallet",
      {
        title: "Buy with the agent's own wallet",
        description:
          "For agents that hold their own Solana wallet and USDC. Re-checks the maker offer, refuses anything labelled avoid or priced over max_price_usdc, and returns a transaction that pays the seller from payer_wallet and moves the ownership NFT to recipient_wallet (the agent's owner; defaults to payer_wallet), atomically. VeriChainX pays the network fee. Sign it with payer_wallet's key, then submit it with send_transaction or any Solana RPC, and track it with order_status. Fund the agent's wallet with only what it may spend.",
        inputSchema: z.object({
          offer_id: z.string().min(4).max(100),
          payer_wallet: z.string().min(32).max(44).describe("The agent's wallet; pays the USDC and signs"),
          recipient_wallet: z.string().min(32).max(44).optional().describe("Who owns the item afterwards, e.g. the agent's owner"),
          max_price_usdc: z.number().positive().describe("Spending cap for this purchase; the purchase is refused above it"),
        }),
      },
      async ({ offer_id, payer_wallet, recipient_wallet, max_price_usdc }) => {
        const checked = await purchaseLinks(offer_id);
        if ("error" in checked) return fail(checked.error!);
        try {
          const r = await preparePurchase(offer_id, payer_wallet, { recipient: recipient_wallet, maxPriceUsdc: fromUsdc(max_price_usdc) });
          return json({
            order_id: r.order.id,
            message: r.message,
            label: checked.label,
            price_usdc: checked.price_usdc,
            payer_wallet,
            recipient_wallet: r.order.buyerWallet,
            transaction: r.transaction,
            next: "Sign with payer_wallet (it is already signed by VeriChainX's fee payer and settlement key), then call send_transaction. The blockhash expires in about a minute.",
          });
        } catch (err) {
          return fail((err as Error).message);
        }
      },
    );

    server.registerTool(
      "send_transaction",
      {
        title: "Send a signed purchase",
        description: "Submit a purchase transaction from buy_with_agent_wallet after the payer has signed it. Returns the Solana signature; then call order_status.",
        inputSchema: z.object({ transaction: z.string().min(100).max(4000).describe("base64, fully signed") }),
      },
      async ({ transaction }) => {
        try {
          const sig = await sendSignedPurchase(transaction);
          return json({ signature: sig, explorer: cluster().explorerTx(sig) });
        } catch (err) {
          return fail((err as Error).message);
        }
      },
    );

    server.registerTool(
      "order_status",
      {
        title: "Track an order",
        description: "Status of a VeriChainX order: pending, paid (USDC settled and the NFT moved), shipped, delivered or failed, with each step's Solana transaction.",
        inputSchema: z.object({ order_id: z.string().uuid() }),
      },
      async ({ order_id }) => {
        const o = await confirmOrder(order_id);
        if (!o) return fail("Order not found");
        return json({
          order_id: o.id,
          status: o.status,
          owner_wallet: o.buyerWallet,
          asset: o.asset,
          amount_usdc: o.amountUsdc,
          events: o.events.map((e) => ({ ...e, explorer: e.sig ? cluster().explorerTx(e.sig) : null })),
        });
      },
    );

    server.registerTool(
      "start_store_checkout",
      {
        title: "Start checkout on a Shopify store",
        description:
          "Open a checkout on the store for a Shopify product (a product_url from find_products or check_product_page), with the shopper's email and shipping address. Re-checks the store first and refuses Avoid. Returns the delivered price (shipping options, tax, automatic discounts), the payment options (Shop Pay, card) and continue_url: the store's prefilled checkout where the shopper reviews and pays. Only send the shopper's details with their permission; they go to the store, which stays the merchant of record.",
        inputSchema: z.object({
          product_url: z.string().url().describe("https://<store>/products/<handle>"),
          variant_id: z.string().max(60).optional().describe("A specific variant; defaults to the one find_products picked or the first available"),
          quantity: z.number().int().min(1).max(10).optional(),
          email: z.string().email(),
          shipping_address: addressSchema,
          marketing_opt_in: z.boolean().optional().describe("Only if the shopper said yes or no to marketing from the store"),
          share_data: z.boolean().optional().describe("Only if the shopper said whether the store may sell or share their data"),
        }),
      },
      async ({ product_url, variant_id, quantity, email, shipping_address, marketing_opt_in, share_data }) => {
        try {
          const url = new URL(product_url);
          if (variant_id) url.searchParams.set("variant", variant_id.replace(/^gid:\/\/shopify\/ProductVariant\//, ""));
          const p = await productFromUrl(url.toString());
          const c = await checkStore(p);
          if (c.recommendation === "avoid") return fail(`Refused: this store is labelled avoid (${c.reasons.join("; ")})`);
          const checkout = await startStoreCheckout({
            store_domain: p.store.domain,
            variant_id: p.variant_id,
            quantity,
            currency: p.currency,
            email,
            address: shipping_address,
            consent: { marketing: marketing_opt_in, share_data },
          });
          return json({ label: c.recommendation, ...checkout, next: "Show the shopper the total, then send them to continue_url to pay. Use choose_store_shipping to change the shipping option." });
        } catch (err) {
          return fail((err as Error).message);
        }
      },
    );

    server.registerTool(
      "choose_store_shipping",
      {
        title: "Change the shipping option",
        description: "Pick another shipping option (an id from start_store_checkout's shipping_options) and get the updated total.",
        inputSchema: z.object({ store_domain: z.string().max(253), checkout_id: z.string().max(200), shipping_option_id: z.string().max(200) }),
      },
      async (input) => {
        try {
          return json(await chooseStoreShipping(input));
        } catch (err) {
          return fail((err as Error).message);
        }
      },
    );

    server.registerTool(
      "account",
      {
        title: "API key account",
        description: `Your API key's free checks left this month (${FREE_CHECKS} a month), USDC balance, paid checks left and the last 30 days of usage. Also credits any top-up that has landed. Needs an API key.`,
        inputSchema: z.object({}),
      },
      async (_args, extra) => {
        const caller = callerOf(extra);
        if (!("keyId" in caller)) return fail("Send an API key as 'Authorization: Bearer <key>'. Get one at /developers.");
        const key = await keyFromToken(tokenOf(extra));
        return key ? json(await accountFor(key)) : fail("Unknown API key");
      },
    );

    server.registerTool(
      "top_up_credits",
      {
        title: "Buy checks with USDC",
        description:
          "Prepay for checks in USDC on Solana (0.10 USDC a check). Returns a Solana Pay link any wallet can pay, and, with payer_wallet, a transaction for that wallet to sign and submit with send_transaction. Credit appears in account once the transfer lands. Needs an API key.",
        inputSchema: z.object({
          amount_usdc: z.number().min(1).max(10_000),
          payer_wallet: z.string().min(32).max(44).optional().describe("The wallet paying; omit to get only the Solana Pay link"),
        }),
      },
      async ({ amount_usdc, payer_wallet }, extra) => {
        const caller = callerOf(extra);
        if (!("keyId" in caller)) return fail("Send an API key as 'Authorization: Bearer <key>'. Get one at /developers.");
        const key = await keyFromToken(tokenOf(extra));
        if (!key) return fail("Unknown API key");
        try {
          return json(await prepareTopup(key, payer_wallet, amount_usdc));
        } catch (err) {
          return fail((err as Error).message);
        }
      },
    );
  },
  { serverInfo: { name: "verichainx", version: "0.1.0" } },
);

// Every call gets a caller: its API key (an unknown key is refused), or its IP when there's none.
const authed = withMcpAuth(handler, async (req, token) => {
  if (!token) return { token: "", clientId: "anonymous", scopes: [], extra: { caller: { ip: clientIp(req) } } };
  const key = await keyFromToken(token);
  if (!key) throw new Error("unknown API key");
  return { token, clientId: key.id, scopes: [], extra: { caller: { keyId: key.id }, token } };
});

async function guarded(req: Request) {
  const keyed = /^Bearer\s+vcx_/i.test(req.headers.get("authorization") ?? "");
  try {
    rateLimit(keyed ? `mcp-key:${req.headers.get("authorization")}` : `mcp:${clientIp(req)}`, keyed ? 120 : 30);
  } catch {
    return Response.json({ error: "Too many requests; slow down" }, { status: 429 });
  }
  return authed(req);
}

export { guarded as GET, guarded as POST, guarded as DELETE };
