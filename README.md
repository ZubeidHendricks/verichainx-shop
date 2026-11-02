# VeriChainX Sol

Verified sellers and ownership that moves with payment, for AI shopping agents, on Solana.

A shopper's agent gets signed offers from merchants' agents and checks each one: is the seller who
they say they are, does the seller hold the item's NFT, and do the listing photos match what the maker
registered? It then buys with one wallet signature. USDC goes to the seller, a 1% fee goes to the
treasury, and the item's Metaplex Core NFT moves to the buyer, all in the same transaction. Every
offer is also a Solana Action, so it can be bought from a Blink.

The full spec is `SOLANA_APP_PLAN.md` in the verichainX-hedera workspace. Prior work is listed in
[`PRIOR_WORK.md`](PRIOR_WORK.md).

## How it works

**Merchants** sign in with their Solana wallet (SIWS) and prove their domain with a DNS TXT record.
Each one gets a service-held vault wallet, an agent signing key and a Core collection.

**Registration.** A merchant uploads photos. Muse Spark picks the item's distinctive marks and SAM
3.1 crops each one; together they form the origin fingerprint. The registration record is
canonical JSON. Its hash is anchored as a `vcx1:` memo signed by the anchoring key, and the full
record is stored so anyone can recompute the hash. Then a Core asset is minted to the merchant's
vault, with `registration_hash`, `origin_sig` and `merchant_domain` attributes. Listing an item sets
the settlement key as the asset's transfer delegate, and delisting revokes it.

**Agents.** The buyer agent (`src/lib/agent/buyer.ts`) broadcasts a signed `need`. Hosted merchant
agents, the resale desk and any `VCX_PEERS` answer with signed `offer` or `decline` envelopes
(`vcx-agent/1`, ed25519 over canonical JSON, CAIP-10 accounts). The agent's tools:
`discover_merchants`, `request_offers`, `verify_seller`, `verify_ownership`, `verify_item`,
`assess_seller_risk`, `present_recommendations` and `prepare_purchase`. The model chooses the order
and writes the reasons, but the Recommended / Caution / Avoid labels come from code (the
guardrail). If the model skips a check, a scripted pass completes it.

**Purchase.** `/api/pay/:offer` re-checks the offer and builds one v0 transaction:

1. Create the seller's USDC account if missing.
2. Send USDC to the seller.
3. Send the fee to the treasury.
4. Run Core `transferV1` with the settlement key as delegate.
5. Write an order memo.

The fee payer and settlement key sign first. Before either signs, the transaction is decompiled
and compared with the expected template, and any extra or altered instruction is refused. The
buyer's wallet adds the last signature. An indexer matches the reference key on chain and marks
the order paid.

**Copies.** A copier can paste another maker's asset id into its own listing. Ownership is
checked on chain, so that offer comes back as *Avoid: NFT belongs to someone else*, and the server
won't build a transaction for it.

**Resale and Shopify.** An owner can list a held item, which re-delegates the asset to the
settlement key; buyers get the same atomic purchase, and the origin record still verifies. Shopify
partner stores install over OAuth. An `orders/paid` webhook (HMAC-checked) creates a claim and
emails a one-time code, and the buyer claims the NFT with that code from the claim page or Blink.

## Setup (devnet)

```bash
npm install
cp .env.example .env.local
npm run keys          # service keys, VAULT_ENCRYPTION_KEY and SESSION_SECRET (never overwrites)
npm run fund          # devnet SOL for fee payer and anchoring key; else use https://faucet.solana.com
npm run setup:devnet  # test USDC mint and treasury account, writes USDC_MINT
npm run db:migrate    # DATABASE_URL: any Postgres
npm run seed          # three verified makers, an unverified seller and a copier, with listed items
npm run dev
```

`/api/health` shows the cluster, RPC slot and key balances. In the app, the buy button offers
1,000 test USDC (`/api/dev/usdc`, devnet only) when a wallet has too little.

### AI

Model ids pick the provider: `meta/…` uses the Meta Model API, `groq/…` uses Groq, and anything
else goes through Vercel AI Gateway. The defaults are Muse Spark for reasoning and vision, SAM
3.1 for segmentation, and Groq (`gpt-oss-120b`, Qwen vision) as the fallback when a Meta call
fails. Spend is tracked per run in `agent_runs` and capped by `AI_BUDGET_USD` and
`AI_DAILY_LIMIT_USD`. With no AI keys at all, everything except photo comparison still works:
`AGENT_ENGINE=scripted` runs the same tools in a fixed order, and registrations fall back to a
plain-photo fingerprint.

## Tests

| Command | What it covers | Last result |
|---|---|---|
| `npm test` | Canonical JSON and memos, envelopes, settlement template guard, verification guardrail, agent parsing, SAM output parsing, Shopify HMAC and sessions | 49 passed |
| `npm run test:devnet` | The §13 acceptance flows on devnet (below), on the `vcx_test` database | 15 passed |
| `npm run test:e2e` | Playwright: a production build on :3100; a Wallet Standard test wallet connects in the UI and buys an item, and the order shows Paid | 1 passed |

The devnet flows:

1. **Domain verification.** A seller counts as verified only with the DNS TXT record; unverified sellers are excluded.
2. **Registration.** The Core asset carries the attributes, collection and delegate, and `/api/verify` recomputes the hash.
3. **Agent shopping.** The agent gets at least three signature-checked offers and its trace includes every tool; merchant agents decline what doesn't fit.
4. **In-app purchase.** The transaction has two token transfers, the Core transfer and the memo. The seller receives 30 − 0.30 USDC and the order is paid within 30s. Double sales are refused (409) and so are buyers without funds (402).
5. **Blink purchase.** The Action headers and label are correct, and the POST transaction buys the item.
6. **Copier.** The offer is Avoid ("NFT belongs to someone else") and payment is refused.
7. **Resale.** The owner lists, a second buyer buys, and the origin still verifies.
8. **Shopify claim.** Bad HMAC returns 401, and a webhook retry creates no new claim. A wrong code is refused, the right code moves the NFT, and a replay returns 409.
9. **Expired offer.** Payment returns 410.

## Scripts

| Script | Does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js (`NEXT_DIST_DIR` picks the build directory) |
| `npm run lint` / `typecheck` | ESLint; route type generation plus `tsc` |
| `npm test` / `test:devnet` / `test:e2e` | See above |
| `npm run keys` / `fund` / `setup:devnet` | Devnet keys, SOL and test USDC |
| `npm run seed` / `seed:photos` | Demo network; `seed:photos` regenerates `seed/photos` with Muse Image |
| `npm run db:generate` / `db:migrate` / `db:studio` | Drizzle |

## API

| Route | |
|---|---|
| `POST /api/agent/shop` | Run the buyer agent (`message`, optional `session_id` to buy from earlier results) |
| `POST /agent/v1/offers`, `GET /.well-known/vcx-agent.json` | This node as a `vcx-agent/1` peer |
| `POST /api/agent/verify-envelope` | Check any envelope's signature |
| `POST /api/pay/:offerId` | Build the atomic purchase transaction (Solana Pay transaction request) |
| `GET/POST /api/actions/offer/:id`, `/api/actions/item/:asset`, `/api/actions/claim/:id`, `/actions.json` | Solana Actions / Blinks |
| `GET /api/orders/:id`, `POST /api/orders/:id/advance` | Order status (runs the indexer); merchant marks shipped/delivered |
| `GET /api/verify/:asset` | Public verification: owner, origin record, hash check, history |
| `/api/merchants/*`, `/api/items/*`, `/api/resale/*` | Merchant session, profile, domain, registration, listing, resale |
| `/shopify/install`, `/auth/callback`, `/shopify/webhooks/orders-paid`, `/api/shopify/*` | Shopify partner app |

## MCP server (for other developers' agents)

VeriChainX's checks are available to any agent as an MCP server at `/api/mcp` (Streamable HTTP).
Create an API key at `/developers` (or `POST /api/keys` with `{ "name": "..." }`) and send it as
`Authorization: Bearer <key>`. Each key gets 100 free checks a month, then 0.10 USDC a check, prepaid in
USDC on Solana with `top_up_credits` (or `POST /api/keys/topup`). A check is one `find_products` or
`check_product_page` call; lookups, purchases and order tracking are free. Without a key: 5 checks an
hour per IP.

```json
{ "mcpServers": { "verichainx": { "url": "https://<your deployment>/api/mcp", "headers": { "Authorization": "Bearer vcx_..." } } } }
```

For clients that only speak stdio: `npx -y mcp-remote https://<your deployment>/api/mcp`.

| Tool | What it does |
|---|---|
| `find_products` | Searches VeriChainX makers and real Shopify stores; every result checked, labelled and scored |
| `check_product_page` | Checks any Shopify product link: domain age, refund policy, reviews, replica wording, dropship signs |
| `verify_item` | Looks up a VeriChainX item by its NFT address: owner, maker, origin record |
| `verify_offer_signature` | Checks a signed offer envelope and whether its signer is a registered merchant |
| `prepare_purchase` | Payment link and Blink for a maker offer that still passes; refuses offers labelled avoid |
| `buy_with_agent_wallet` | For bots with their own Solana wallet: re-checks the offer, enforces a spending cap, and returns a transaction that pays from the bot's USDC and moves the NFT to its owner |
| `send_transaction` | Submits the purchase once the bot has signed it |
| `order_status` | Tracks the order: pending, paid, shipped, delivered, each step with its Solana transaction |
| `start_store_checkout` | Shopify store items: re-checks the store, opens a checkout with the shopper's address and returns the delivered price and a prefilled checkout link (Shop Pay or card) |
| `choose_store_shipping` | Switches the store checkout's shipping option and returns the new total |
| `account` | The key's free checks left, USDC balance and last 30 days of usage |
| `top_up_credits` | Prepays checks in USDC: a Solana Pay link, or a transaction for the agent's wallet to sign |

Nothing in the server can move funds on its own. Maker purchases are signed by the shopper's wallet or
by the agent's own wallet (fund it with only what it may spend); store items are paid for by the shopper
on the store's own checkout, which `start_store_checkout` opens prefilled through Shopify's Checkout MCP. `scripts/agent-buy.mts` is a complete bot that funds itself from the devnet faucet, finds a
recommended offer and buys it: `npx tsx scripts/agent-buy.mts https://verichainx-shop.vercel.app "leather wallet"`.

## Layout

```
src/app/              pages (/, /i/[asset], /orders/[id], /claim/[id], /merchant, /partners) and routes
src/components/       UI: Hallmark seal, offer cards, buy button, agent, merchant dashboard
src/db/               Drizzle schema (§12) and client
src/lib/solana/       Core assets, USDC, memos, settlement transaction and template guard
src/lib/agent/        envelopes, buyer agent, merchant agents, peers
src/lib/ai/           model routing, Muse Spark + SAM fingerprints, photo comparison
src/lib/verify/       seller, ownership, origin and photo checks; risk; the guardrail
src/lib/market/       merchants, items, offers, purchase, resale, claims, Shopify, SIWS, domains
scripts/              keys, funding, devnet setup, seeding
seed/                 demo catalogue and Muse Image photos
tests/  e2e/          Vitest (unit, devnet) and Playwright
drizzle/              SQL migrations
```

## Not done yet

- Deployment: Vercel, Neon and Blob are not provisioned. Nothing here is on mainnet, and mainnet
  keys would need KMS (§7.5).
- No Helius key, so the public devnet RPC is used and can rate-limit.
- The Blinks are not registered with Dialect, so they unfurl only on dial.to or with a registry entry.
