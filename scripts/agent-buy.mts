// A shopping bot that pays in USDC from its own Solana wallet, through the VeriChainX MCP server.
// Devnet only: it gets test USDC from the faucet, finds a recommended maker offer, buys it under a
// spending cap and waits for the order to settle. Copy this into your own agent.
//
// Usage: npx tsx scripts/agent-buy.mts [app url] [query] [owner wallet]
//   e.g. npx tsx scripts/agent-buy.mts https://verichainx-shop.vercel.app "leather wallet"
import { Keypair, VersionedTransaction } from "@solana/web3.js";

const [base = "https://verichainx-shop.vercel.app", query = "leather wallet", owner] = process.argv.slice(2);
const CAP_USDC = 100;

let id = 0;
async function call(name: string, args: Record<string, unknown>) {
  const res = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const result = JSON.parse(text.slice(text.indexOf("data: ") + 6).split("\n")[0]).result;
  if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
  return JSON.parse(result.content[0].text);
}

// The bot's own wallet. A real agent loads its key from a secret store and is funded by its owner
// with only what it may spend.
const bot = Keypair.generate();
console.log(`bot wallet   ${bot.publicKey.toBase58()}`);
const faucet = await fetch(`${base}/api/dev/usdc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: bot.publicKey.toBase58() }) });
if (!faucet.ok) throw new Error(`faucet: ${(await faucet.json()).error}`);
console.log("funded       1000 test USDC");

const found = await call("find_products", { query, max_price_usd: CAP_USDC });
const pick = found.makers.find((m: { label: string }) => m.label === "recommended");
if (!pick) throw new Error(`no recommended maker offer for "${query}"`);
console.log(`picked       ${pick.title} · ${pick.price} · score ${pick.scorecard.overall} (${pick.scorecard.grade})`);

const buy = await call("buy_with_agent_wallet", { offer_id: pick.offer_id, payer_wallet: bot.publicKey.toBase58(), recipient_wallet: owner, max_price_usdc: CAP_USDC });
const tx = VersionedTransaction.deserialize(Buffer.from(buy.transaction, "base64"));
tx.sign([bot]);
const sent = await call("send_transaction", { transaction: Buffer.from(tx.serialize()).toString("base64") });
console.log(`sent         ${sent.explorer}`);

for (let i = 0; i < 30; i++) {
  const o = await call("order_status", { order_id: buy.order_id });
  if (o.status !== "pending") {
    console.log(`order        ${o.status} · NFT owner ${o.owner_wallet}`);
    process.exit(o.status === "paid" ? 0 : 1);
  }
  await new Promise((r) => setTimeout(r, 2000));
}
throw new Error("order still pending after a minute");
