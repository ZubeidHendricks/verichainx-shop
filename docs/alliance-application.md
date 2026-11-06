# Alliance ALL19 application: draft answers

**Submitted November 6, 2026.** Founder intro video (unlisted): https://youtu.be/ChI9EQP5WFo

Drafts for the ALL19 form (regular deadline November 18, 2026). The form's questions load only after
the first founder's email, so these follow the usual accelerator questions; move them into whatever the
form actually asks. Fill every `[FILL IN]` before submitting. The short and long versions are there
so you can match each field's limit.

Positioning: an infrastructure company, not a shopping app. The marketplace and shopping agent prove the
checks work; the verification API, scorecard and settlement are what we sell.

Sources for the "Why now" claims:
- Visa, BILL and Billtrust pilot (Oct 20, 2026): https://investor.visa.com/news/news-details/2026/Visa-BILL-and-Billtrust-Launch-First-Live-Pilot-for-Trusted-AI-Agent-Payments-Between-Buyer-and-Supplier-Platforms/default.aspx
- Mastercard trust and intelligence services (Sep 30, 2026): https://www.mastercard.com/us/en/news-and-trends/press/2026/september/new-trust-and-intelligence-services.html

Links to have ready:
- Live app: `https://verichainx-shop.vercel.app` (devnet)
- Demo video: `demo/out/verichainx-sol-demo.mp4` (1:42). Upload it to YouTube (unlisted) or Loom and paste the link
- Code: `[FILL IN: GitHub URL once pushed]`
- Earlier work: github.com/ZubeidHendricks (verichainX-hedera, AfriChain, GlobalChain Muse)

---

## Company name

VeriChainX `[FILL IN: confirm the name; the spec calls "VeriChainX Sol" a placeholder]`

## One-liner

Trust infrastructure for agentic commerce: before an AI agent buys, VeriChainX checks the seller, the
product and the ownership claim, then settles payment and ownership together on Solana.

## What are you building? (short)

Trust infrastructure for agentic commerce. We sell the checks and the settlement to other agents,
marketplaces and merchants; our own shopping agent is the working demonstration. A shopper's AI agent gets signed offers from merchants' agents and
checks three things before it buys: the seller is who they say they are, the seller's wallet actually
holds the item's ownership NFT, and the listing photos match the marks the maker registered. Then the
buyer signs once: USDC goes to the maker and the NFT comes back in the same Solana transaction.

## What are you building? (long)

AI agents are starting to shop for people, but they can't tell a real seller from a copy. Product
photos, storefronts and "certificates of authenticity" are all trivially cloned, and an agent will
happily buy from a convincing fake.

VeriChainX gives agents proof instead of appearances:

- **Verified sellers.** Merchants sign in with a Solana wallet and prove their domain with a DNS
  record. Their agent signs every offer.
- **An origin record for each item.** When a maker registers an item, a vision model picks its
  distinctive marks (a stamp, a clasp, a stitch pattern) and a segmentation model crops each one. The
  record's hash is anchored on Solana and the item is minted as a Metaplex Core NFT in the maker's
  wallet.
- **Checks an agent can run.** Is the offer signed by a verified merchant? Does that merchant's
  wallet hold the NFT right now? Does the anchored hash recompute? Do the listing photos match the
  registered marks? A copier who reuses a real item's photos, QR code or NFT id fails the ownership
  check, because the NFT isn't in their wallet. The agent labels the offer Avoid and the server
  refuses to build a purchase for it.
- **Ownership that moves with payment.** Buying is one transaction the buyer signs in their own
  wallet: USDC to the seller, a 1% fee to the network, and the NFT to the buyer. It succeeds or fails
  as a whole. The NFT then carries the item's history into resale and warranty.
- **Everywhere offers already go.** Every offer is a Solana Action (Blink), so it can be bought from
  a post. Shopify stores install an app, and their orders mint a claimable NFT for the buyer.

## What's built (status)

All of it runs end to end on Solana devnet today:

- Merchant onboarding (wallet sign-in, DNS verification), item registration with AI fingerprints,
  Metaplex Core NFTs and on-chain origin records.
- A tool-calling buyer agent (Muse Spark, with Groq as fallback) that collects signed offers, verifies
  seller, ownership, origin and photos, and ranks them. The Recommended / Avoid labels are enforced in
  code, not left to the model.
- The atomic USDC + fee + NFT purchase, with a server-side guard that refuses any transaction that
  doesn't match the expected template.
- Blinks, resale by the current owner, a Shopify partner app with one-time claim codes, and an open
  signed-message format so agents on other chains can trade with it.
- Real-world shopping: the agent asks the shopper what they need (budget, size, country), then also
  searches live products from Shopify stores. Every store is checked on domain age, refund policy,
  reviews, replica and brand-copy wording, and dropship signs (supplier apps, "Ships From" options,
  overseas shipping).
- A scorecard on every result (authentic, seller, quality, value, delivery, 0-100 with the evidence
  behind each number), computed in code so a model can't inflate it.
- An MCP server for other developers' agents: find verified products, check any Shopify product link,
  verify an item or a signed offer, and prepare a purchase the shopper signs.
- Tests: 79 unit tests, 17 devnet acceptance tests that send real transactions, and a browser test
  that buys an item through the UI with a wallet.

It isn't on mainnet, and there are no paying merchants yet.

## Why now?

- **Agents are starting to transact, and the card networks are building trust for the agent.** On
  October 20, 2026, Visa, BILL and Billtrust launched a live pilot of agent payments using Visa's
  Trusted Agent Protocol. On September 30, 2026, Mastercard added trust and intelligence services to
  Agent Pay (identity, intent, controls). Alongside x402, ACP and AP2, these answer "is this agent
  authorised to pay?" None of them answers "is this seller real, and is this item genuine?" That is
  the layer we build, and it gets more valuable as agents buy at machine speed.
- **Stablecoin checkout is ready.** USDC on Solana settles in seconds for a fraction of a cent, which
  is what makes paying and handing over ownership in one transaction practical for a $30 item.
- **Vision models got good enough to fingerprint physical goods** from ordinary photos, so a maker can
  register an item in under a minute with no hardware tags.

## Why Solana?

- Payment and ownership can move together because USDC, the NFT standard (Metaplex Core) and the
  transaction are all on one chain. v1 needs no custom program, so there is no audit dependency.
- Transactions are fast and cheap, and USDC is native.
- Solana Pay and Blinks give every offer a distribution channel from day one.

## Who are your users / customers?

- **Independent makers and brands, including Shopify stores**, who lose sales and reputation to
  copies and want agents to recognise them as genuine. They pay.
- **Shoppers and their agents**, who want a genuine item at a fair price, with proof they own it.
- **Resellers and second owners**, who need to prove an item is genuine and theirs.

First market: `[FILL IN: e.g. African craft and fashion makers, building on AfriChain, or another
niche you know]`.

## Business model

A B2B infrastructure business: we earn whenever an agent needs to establish trust before buying,
whether or not the purchase happens through us. An agent typically checks many offers for each one
it buys, so verification revenue doesn't depend on our own marketplace volume.

- **Verification API (usage-based):** agents, marketplaces and shopping apps call our checks and
  scorecard over an API / MCP server, starting at about $0.10 per verification with volume discounts.
  Free tier of 100 checks a month; developer plans from $99/month.
- **Transaction fee:** 1% of every sale settled through VeriChainX, collected inside the same Solana
  transaction that moves the USDC and the NFT. This already runs on devnet. Checks that lead to a sale
  settled through us aren't billed separately, so no one pays twice.
- **Merchant plans:** registering items is free. A paid tier (about $49-$499/month) adds origin
  records at volume, agent placement, analytics and the Shopify app.
- **Resale:** an optional maker royalty plus the transaction fee on every resale through the network.

Customers pay in USD or USDC. There is no token, and none is needed for the business to work.
These prices are starting points to test with pilot customers, not validated rates.

## Competition / alternatives

- **Agent payment protocols and card-network agent programs** (x402, ACP, AP2, Visa's Trusted Agent
  Protocol, Mastercard Agent Pay): they verify that the agent is authorised to pay. VeriChainX
  verifies the seller, the product and the ownership claim. These are complementary, with some
  overlap as the networks add fraud intelligence; we sit alongside them and settle in USDC on Solana.
- **Brand authenticity platforms** (Arianee, the Aura consortium, VeChain): enterprise and brand-led,
  built for luxury houses, not for independent makers, and not agent-facing.
- **Marketplaces' own verification** (StockX, eBay's Authenticity Guarantee): a central inspector per
  category, slow and expensive. It doesn't travel with the item off the platform.

What's different: the checks are designed for an agent to run in seconds, and the proof is the NFT
being in the seller's wallet, not a certificate image that can be copied.

## Retailers that block agents (Amazon)

Amazon blocks outside shopping agents and won a preliminary injunction against Perplexity's Comet
agent in March 2026. We don't scrape or sign in to any retailer that hasn't opted in. We buy only
through channels built for agents: our own merchants' signed offers, settled on Solana, and Shopify's
catalog, where the shopper checks out on the store's own site. As more merchants allow agents (through
Shopify and Google's Universal Commerce Protocol, OpenAI and Stripe's Agentic Commerce Protocol, and
the card networks' agent programs), the checks we sell matter more, not less: every agent still has
to decide which seller to trust.

## Traction / metrics

`[FILL IN before submitting]`: by Nov 18, report what is true then. The spec says to track:

- Merchants onboarded and items registered.
- Agent and Blink purchases on devnet.
- Copies caught in tests and demos.
- Time from asking the agent to a settled purchase. In the demo, the agent's checks take about 40
  seconds and the purchase settles a few seconds after the buyer signs.
- Shopify installs. The goal in the spec is 3–5 real merchant installs.

## Founders

`[FILL IN: name, location, role, background, full-time?]`

Suggested shape, built from the earlier projects: I've built on this problem across several chains
and hackathons:

- **VeriChainX** (Aug 2025): AI counterfeit detection and brand protection.
- **VeriChainX on Hedera** (Hello Future hackathon): public product passports anchored on-chain.
- **AfriChain** (Aug–Oct 2025): maker registration, NFT authenticity certificates and QR
  verification.
- **GlobalChain Muse** (Meta Global AI Developer Hackathon, submitted Nov 4, 2026): Muse Spark agents
  that buy from each other with signed offers and an atomic payment-for-NFT swap.

Open source that developers use:

- **YouTube MCP server** (github.com/ZubeidHendricks/youtube-mcp-server, npm
  `zubeid-youtube-mcp-server`): 109,697 npm downloads since May 2025 and 594 GitHub stars
  (checked Nov 6, 2026).
- **TOAD, Token-Oriented Agentic Development** (github.com/ZubeidHendricks/toad): a compile-first
  framework for AI agents. Agents are written in a compact, TOON-derived `.agent` file and the `toac`
  compiler emits typed TypeScript, with type-checked prompt templates. Live playground:
  https://zubeidhendricks.github.io/toad/

VeriChainX on Solana is the version built to become a company.

`[FILL IN: why you, and what you've shipped or run outside hackathons]`

## Will you relocate to San Francisco?

Yes. I'm prepared to relocate VeriChainX from Cape Town to San Francisco and work onsite. As AI agents
start buying on people's behalf, checking that the product, the seller and the ownership claim are
real becomes infrastructure. The teams building agent payments, the AI labs, and the merchants and
investors I need are in San Francisco. Being there puts me next to the partners and early customers
who will decide whether VeriChainX becomes the trust layer for agentic commerce.

## How long have you been working on this?

On the problem: since `[FILL IN, e.g. mid-2025]` (the first VeriChainX). On the Solana app: since
late October 2026. Prior work and what was built when is listed in `PRIOR_WORK.md`.

## Have you launched a token?

`[Include if the form asks; disclose it either way if a partner asks. Creator wallet 91HeuBhh…rQ8QG is the founder's.]`

Yes. $VCX ("Verichain X", mint `3oZ1AU5QoJZx3q6tLFqwgShnnHYjVks3p4LiBRyXpump`) was launched on pump.fun
in October 2025, during the earlier VeriChainX work, and moved to a trading pool in July 2026. Mint and
freeze authority are both disabled, so no more can be minted and no holder can be frozen. It has
about 88 holders and little trading. The company's business doesn't depend on it: customers pay in
USD or USDC, and the product works without the token. Any future use (for example, optional
verification credits) would come only after legal review.

## Fundraising so far

`[FILL IN: none / grants / prizes]`

## What will you do with the investment and the 3 months?

`[FILL IN / edit]`

1. **Mainnet.** Move the service keys to a KMS, add monitoring, and do a security review of the
   settlement path.
2. **First 50 makers.** Onboard them through Shopify and direct outreach in `[market]`, so that each
   has verified items that agents can buy.
3. **Distribution.** Make VeriChainX the verification step that other shopping agents call: publish
   the signed-offer format and the checks as an open API / MCP server.
4. **Prove the loop.** Real purchases, real resales and copies caught in the wild, as the Demo Day
   numbers.

## Anything else?

The demo video shows the full loop on devnet:
1. A Muse Spark agent ranks signed offers.
2. A copy that reuses a real tote's NFT is marked Avoid because the NFT isn't in the copier's
   wallet, and buying it is blocked.
3. The genuine tote is bought with one signature, and the explorer shows USDC, the fee and the NFT
   moving in one transaction.
4. The item's public record shows its new owner, the origin record and the maker's marks.
