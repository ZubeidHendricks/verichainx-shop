// VeriChainX as an MCP server, for other developers' shopping agents. Streamable HTTP at /api/mcp.
// The same checks and scorecards our own agent uses; labels are computed in code, and nothing here can
// move funds (purchases are links the shopper signs in their own wallet or a store's own checkout).
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";

import { findVerified, purchaseLinks, type RankedOffer, type StoreOffer } from "@/lib/agent/buyer";
import { verifySolanaEnvelope, type Envelope } from "@/lib/agent/envelope";
import { cluster } from "@/lib/env";
import { clientIp, jsonSafe, rateLimit } from "@/lib/http";
import { fromUsdc } from "@/lib/money";
import { confirmOrder, preparePurchase, sendSignedPurchase } from "@/lib/market/purchase";
import { formatPrice } from "@/lib/market/shopify-catalog";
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
  checkout_url: s.recommendation === "avoid" ? null : s.checkout_url,
  note: "Bought on the store's own checkout by the shopper; no ownership NFT.",
});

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
      async ({ query, max_price_usd, ships_to, size }) => {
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
      async ({ url }) => {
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
  },
  { serverInfo: { name: "verichainx", version: "0.1.0" } },
);

// Free and keyless for now, rate-limited per IP; usage metering comes with API keys.
async function guarded(req: Request) {
  try {
    rateLimit(`mcp:${clientIp(req)}`, 30);
  } catch {
    return Response.json({ error: "Too many requests; slow down" }, { status: 429 });
  }
  return handler(req);
}

export { guarded as GET, guarded as POST, guarded as DELETE };
