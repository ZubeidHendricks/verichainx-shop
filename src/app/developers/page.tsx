import { appUrl } from "@/lib/env";

export const metadata = { title: "Developers · VeriChainX" };

const TOOLS = [
  ["find_products", "Search VeriChainX makers and real Shopify stores. Every result comes back checked, labelled (recommended, caution, avoid) and scored 0-100 on authentic, seller, quality, value and delivery."],
  ["check_product_page", "Check any Shopify product link before your agent buys: domain age, refund policy, reviews, replica and brand-copy wording, and dropship signs."],
  ["verify_item", "Look up a VeriChainX item by its Solana NFT address: current owner, maker and origin record."],
  ["verify_offer_signature", "Check a signed offer and whether its signer is a registered merchant agent."],
  ["prepare_purchase", "A payment link and Blink for a maker offer that still passes, for a shopper to sign in their own wallet. Refuses anything labelled avoid."],
  ["buy_with_agent_wallet", "For bots with their own Solana wallet. Re-checks the offer, refuses anything over your spending cap, and returns one transaction that pays the maker from the bot's USDC and moves the ownership NFT to the bot's owner. We pay the network fee."],
  ["send_transaction", "Submits the purchase once the bot has signed it."],
  ["order_status", "Tracks the order from paid to delivered, with the Solana transaction for each step."],
] as const;

export default function DevelopersPage() {
  const url = appUrl("/api/mcp");
  const config = JSON.stringify({ mcpServers: { verichainx: { url } } }, null, 2);
  return (
    <div className="mx-auto grid max-w-3xl gap-10 px-4 py-12">
      <div className="grid gap-4">
        <p className="eyebrow">For developers</p>
        <h1 className="display text-[clamp(2.4rem,6vw,4rem)]">Give your agent a reason to trust a seller.</h1>
        <p className="text-lg text-[var(--ink-soft)]">
          Our checks are an MCP server. Your shopping agent calls them before it buys and gets back evidence, a label and a scorecard, not a
          guess. The labels are computed by fixed rules, so no model can talk a copy into a recommendation.
        </p>
      </div>

      <section className="grid gap-3">
        <h2 className="display text-2xl">Connect</h2>
        <p className="text-[var(--ink-soft)]">Streamable HTTP. Free while in beta, 30 calls a minute per IP. Add it to any MCP client:</p>
        <pre className="raised overflow-x-auto p-4">
          <code className="mono">{config}</code>
        </pre>
        <p className="text-sm text-[var(--ink-soft)]">
          Clients that only speak stdio: <code className="mono">npx -y mcp-remote {url}</code>
        </p>
      </section>

      <section className="grid gap-3">
        <h2 className="display text-2xl">Tools</h2>
        <dl className="raised divide-y divide-[var(--rule)]">
          {TOOLS.map(([name, text]) => (
            <div key={name} className="grid gap-1 p-4 sm:grid-cols-[13rem_1fr] sm:gap-4">
              <dt className="mono font-semibold">{name}</dt>
              <dd className="text-[var(--ink-soft)]">{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="grid gap-3">
        <h2 className="display text-2xl">Let your bot pay in USDC</h2>
        <p className="text-[var(--ink-soft)]">
          Give your agent its own Solana wallet and fund it with only what it may spend. It finds a recommended offer, calls{" "}
          <code className="mono">buy_with_agent_wallet</code> with a cap, signs, and sends. The item&apos;s ownership NFT lands in your wallet, not the
          bot&apos;s, in the same transaction as the payment.
        </p>
        <ol className="raised grid list-decimal gap-1.5 p-4 pl-9 text-[var(--ink-soft)]">
          <li>
            <code className="mono">find_products</code> → pick a result labelled recommended
          </li>
          <li>
            <code className="mono">buy_with_agent_wallet</code> with <code className="mono">payer_wallet</code>, <code className="mono">recipient_wallet</code> and{" "}
            <code className="mono">max_price_usdc</code>
          </li>
          <li>Sign the returned transaction with the bot&apos;s key</li>
          <li>
            <code className="mono">send_transaction</code>, then <code className="mono">order_status</code> until it says paid
          </li>
        </ol>
        <p className="text-sm text-[var(--ink-soft)]">
          A complete bot that does this on devnet is in the repo at <code className="mono">scripts/agent-buy.mts</code>.
        </p>
      </section>

      <section className="grid gap-3">
        <h2 className="display text-2xl">What it can&apos;t do</h2>
        <ul className="grid list-disc gap-1.5 pl-5 text-[var(--ink-soft)]">
          <li>Move money on its own. Maker purchases are signed by the shopper&apos;s wallet or your bot&apos;s; store items are bought on the store&apos;s own checkout.</li>
          <li>Buy from stores that don&apos;t allow agents. We search through Shopify&apos;s catalog, which is built for agents, and never scrape or sign in to other retailers.</li>
          <li>Prove a physical item is genuine on its own. A clean scorecard means the seller and listing checked out, with the evidence attached.</li>
        </ul>
      </section>
    </div>
  );
}
