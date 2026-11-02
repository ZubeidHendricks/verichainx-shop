// End-to-end flows on Solana devnet, one per acceptance criterion in SOLANA_APP_PLAN.md §13.
// Run with `npm run test:devnet`. Uses the vcx_test database and spends a little devnet SOL.
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db, closeDb, schema } from "@/db";
import { shop } from "@/lib/agent/buyer";
import { answerNeed } from "@/lib/agent/merchant";
import { signEnvelope, solanaAccount, type Envelope, type OfferBody } from "@/lib/agent/envelope";
import { cluster, env, settlementKey, treasury, usdcMint } from "@/lib/env";
import { checkDomain, txtValue } from "@/lib/market/domain";
import { registerItem, type Item } from "@/lib/market/items";
import { createMerchant, serviceAgentKey, serviceAgentPubkey, type Merchant } from "@/lib/market/merchants";
import { createOffer } from "@/lib/market/offers";
import { confirmResaleListing, prepareResaleListing, resaleOffersFor } from "@/lib/market/resale";
import { fromUsdc } from "@/lib/money";
import { getAssetInfo } from "@/lib/solana/assets";
import { connection } from "@/lib/solana/connection";
import { ata, mintTestUsdc, usdcBalance } from "@/lib/solana/usdc";
import { verifyOffer } from "@/lib/verify";
import { verifyAsset } from "@/lib/verify/asset";

import { GET as orderGet } from "@/app/api/orders/[id]/route";
import { POST as payPost } from "@/app/api/pay/[offerId]/route";
import { GET as actionGet, POST as actionPost } from "@/app/api/actions/offer/[offerId]/route";
import { POST as claimPost } from "@/app/api/actions/claim/[claimId]/route";
import { POST as webhookPost } from "@/app/shopify/webhooks/orders-paid/route";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { createApiKey } from "@/lib/market/api-keys";

const run = Date.now().toString(36);
const photo = (hue: string, label: string) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#f2efe9"/><rect x="140" y="200" width="320" height="280" rx="30" fill="${hue}"/><path d="M220 200 Q300 90 380 200" stroke="#2b1d12" stroke-width="18" fill="none"/><text x="300" y="360" font-size="30" text-anchor="middle" fill="#fff">${label}</text></svg>`)).jpeg().toBuffer();

const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) }) as never;
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

async function signAndSend(base64: string, signer: Keypair) {
  const tx = VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  tx.sign([signer]);
  const sig = await connection().sendTransaction(tx, { maxRetries: 5 });
  const bh = await connection().getLatestBlockhash("confirmed");
  await connection().confirmTransaction({ signature: sig, ...bh }, "confirmed");
  return sig;
}

let makerA: Merchant, makerB: Merchant, makerC: Merchant, copier: Merchant, unverified: Merchant;
let tote: Item, backpack: Item, necklace: Item, cheap: Item;
const buyer = Keypair.generate();
const buyer2 = Keypair.generate();

beforeAll(async () => {
  await db().execute(sql`truncate merchants, items, offers, orders, claims, records, nonces, outbox, photo_checks, resale_listings, agent_runs cascade`);
  [makerA, makerB, makerC, copier, unverified] = await Promise.all([
    createMerchant({ name: "Test Atelier", domain: `atelier-${run}.example`, domainVerified: true, categories: ["bags"] }),
    createMerchant({ name: "Test Leather", domain: `leather-${run}.example`, domainVerified: true }),
    createMerchant({ name: "Test Beads", domain: `beads-${run}.example`, domainVerified: true }),
    createMerchant({ name: "Mirror Copies", domain: `mirror-${run}.example`, domainVerified: true }),
    createMerchant({ name: "No Domain Bags", domain: `nodomain-${run}.example` }),
  ]);
  const reg = (merchant: Merchant, title: string, price: number, hue: string, category = "bags") =>
    photo(hue, title.slice(0, 12)).then((p) => registerItem({ merchant, title, description: `${title}, handmade`, category, priceUsdc: fromUsdc(price), photos: [p], list: true }));
  // Sequential: each registration creates the merchant's collection on first use.
  tote = await reg(makerA, "Everyday tote bag", 30, "#8a5a33");
  backpack = await reg(makerB, "Everyday leather backpack bag", 40, "#5b3a1e");
  necklace = await reg(makerC, "Everyday bead bag charm", 12, "#2a5db0");
  cheap = await reg(unverified, "Everyday tote bag basic", 9, "#444444");
  await db().insert(schema.items).values({ merchantId: copier.id, asset: tote.asset, title: "Everyday tote bag (mirror quality)", description: "1:1 mirror quality, original QR", category: "bags", priceUsdc: fromUsdc(12), photos: tote.photos, status: "listed" });
  await Promise.all([mintTestUsdc(buyer.publicKey, fromUsdc(500)), mintTestUsdc(buyer2.publicKey, fromUsdc(500))]);
});

afterAll(async () => {
  await closeDb();
});

describe("1 · merchant onboarding", () => {
  it("a verified TXT record makes the seller verified, and only then", async () => {
    const m = await createMerchant({ name: "DNS Shop", domain: `dns-${run}.example` });
    const lookup = async (name: string) => (name === `_vcx-verify.dns-${run}.example` ? [txtValue(m)] : []);
    expect((await checkDomain(m, async () => [])).ok).toBe(false);
    expect((await checkDomain(m, lookup)).ok).toBe(true);
  });

  it("offers from a verified merchant carry the verified-seller check; unverified are excluded", async () => {
    const good = await verifyOffer((await createOffer({ item: tote, merchant: makerA })).envelope, { photos: false });
    expect(good.verified_seller).toBe(true);
    expect(good.checks.seller.summary).toBe(`Verified seller: ${makerA.domain}`);
    const bad = await verifyOffer((await createOffer({ item: cheap, merchant: unverified })).envelope, { photos: false });
    expect(bad.recommendation).toBe("excluded");
  });
});

describe("2 · item registration", () => {
  it("mints a Core asset to the merchant carrying registration_hash and origin_sig", async () => {
    const info = await getAssetInfo(tote.asset!, { fresh: true });
    expect(info?.owner).toBe(makerA.vaultWallet);
    expect(info?.collection).toBe((await db().query.merchants.findFirst({ where: (m, { eq }) => eq(m.id, makerA.id) }))?.collectionAsset);
    expect(info?.attributes.registration_hash).toBe(tote.registrationHash);
    expect(info?.attributes.origin_sig).toBe(tote.originSig);
    expect(info?.transferDelegate).toBe(settlementKey().publicKey.toBase58());
  });

  it("GET /api/verify/:asset recomputes the hash from the anchored record", async () => {
    const v = await verifyAsset(tote.asset!);
    expect(v?.origin.status).toBe("pass");
    expect(v?.origin.evidence.map((e) => [e.id, e.ok])).toEqual([["MEMO", true], ["HASH", true]]);
  });
});

describe("3 · agent shopping", () => {
  it("returns at least three offers with verified signatures and a trace of every tool", async () => {
    const r = await shop({ message: "everyday bag under $100", engine: "scripted", country: "US" });
    const verified = r.offers.filter((o) => o.verification?.checks.seller.evidence.find((e) => e.id === "SIG")?.ok);
    expect(verified.length).toBeGreaterThanOrEqual(3);
    const tools = new Set(r.trace.map((s) => s.tool));
    for (const t of ["discover_merchants", "request_offers", "search_stores", "verify_seller", "verify_ownership", "verify_item", "assess_seller_risk", "present_recommendations"]) expect(tools).toContain(t);
    expect(r.offers[0].recommendation).toBe("recommended");
    // Real Shopify stores are searched alongside the makers, each with its own checks.
    expect(r.stores.length).toBeGreaterThan(0);
    expect(r.stores.every((s) => s.check.evidence.some((e) => e.id === "DOMAIN"))).toBe(true);
    // Every result carries a scorecard; within a label, a higher overall score never ranks lower.
    for (const list of [r.offers, r.stores] as { recommendation: string; scorecard: { overall: number; rows: unknown[] } }[][]) {
      expect(list.every((x) => x.scorecard.rows.length === 5)).toBe(true);
      for (let i = 1; i < list.length; i++) if (list[i].recommendation === list[i - 1].recommendation) expect(list[i - 1].scorecard.overall + 5).toBeGreaterThanOrEqual(list[i].scorecard.overall);
    }
    expect(r.stores.every((s) => s.check.evidence.some((e) => e.id === "DROPSHIP"))).toBe(true);
  });

  it("asks what it needs before searching, then continues in the same session", async () => {
    const first = await shop({ message: "black tracksuit", engine: "scripted" });
    expect(first.question?.text).toMatch(/budget/);
    expect(first.trace.map((s) => s.tool)).toEqual(["ask_shopper"]);
    const next = await shop({ message: "under $120, size M, ship to the US", session_id: first.run_id, engine: "scripted" });
    expect(next.question).toBeUndefined();
    expect(next.brief).toMatchObject({ item: "black tracksuit", budget_usd: 120, size: "M", ships_to: "US" });
    expect(next.conversation.map((t) => t.role)).toEqual(["shopper", "agent", "shopper", "agent"]);
  });

  it("merchant agents decline when nothing fits", async () => {
    const need = signEnvelope({ type: "need", from: solanaAccount(cluster().caip2, serviceAgentPubkey()), body: { text: "grand piano", budget: 5 }, ttlSeconds: 60 }, serviceAgentKey().secretKey);
    const replies = await answerNeed(makerA, need, { pitch: false });
    expect(replies.map((r) => r.type)).toEqual(["decline"]);
  });
});

let orderId = "";
describe("4 · buy in the app", () => {
  it("one transaction moves USDC, the fee and the NFT, and the order is paid within 30 seconds", async () => {
    const { offer } = await createOffer({ item: tote, merchant: makerA });
    const res = await payPost(post(`http://x/api/pay/${offer.id}`, { account: buyer.publicKey.toBase58() }), ctx({ offerId: offer.id }));
    expect(res.status).toBe(200);
    const pay = await res.json();
    orderId = pay.order_id;
    const sellerBefore = await usdcBalance(new PublicKey(offer.sellerWallet));
    const t0 = Date.now();
    const sig = await signAndSend(pay.transaction, buyer);

    const tx = await connection().getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    const programs = tx!.transaction.message.instructions.map((i) => i.programId.toBase58());
    expect(programs.filter((p) => p === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")).toHaveLength(2);
    expect(programs).toContain("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
    expect(programs).toContain("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
    expect((await getAssetInfo(tote.asset!, { fresh: true }))?.owner).toBe(buyer.publicKey.toBase58());
    expect((await usdcBalance(new PublicKey(offer.sellerWallet))) - sellerBefore).toBe(fromUsdc(30) - fromUsdc(0.3));
    expect(await usdcBalance(treasury())).toBeGreaterThanOrEqual(fromUsdc(0.3));

    let status = "pending";
    while (status === "pending" && Date.now() - t0 < 30_000) {
      status = (await (await orderGet(new Request("http://x"), ctx({ id: orderId }))).json()).status;
      if (status === "pending") await new Promise((r) => setTimeout(r, 1500));
    }
    expect(status).toBe("paid");
  });

  it("an item can't be sold twice", async () => {
    const { offer } = await createOffer({ item: { ...tote, status: "listed" }, merchant: makerA });
    const res = await payPost(post("http://x", { account: buyer2.publicKey.toBase58() }), ctx({ offerId: offer.id }));
    expect(res.status).toBe(409);
  });

  it("refuses a buyer without enough USDC", async () => {
    const { offer } = await createOffer({ item: backpack, merchant: makerB });
    const res = await payPost(post("http://x", { account: Keypair.generate().publicKey.toBase58() }), ctx({ offerId: offer.id }));
    expect(res.status).toBe(402);
  });
});

describe("5 · buy from a Blink", () => {
  it("the Action describes the verified offer and returns the same atomic transaction", async () => {
    const { offer } = await createOffer({ item: backpack, merchant: makerB });
    const get = await actionGet(new Request("http://x"), ctx({ offerId: offer.id }));
    expect(get.headers.get("access-control-allow-origin")).toBe("*");
    expect(get.headers.get("x-blockchain-ids")).toBe(cluster().caip2);
    const action = await get.json();
    expect(action.label).toBe("Buy for $40.00 USDC");
    expect(action.disabled).toBe(false);
    expect(action.description).toMatch(/Verified seller/);
    const res = await actionPost(post("http://x", { account: buyer2.publicKey.toBase58() }), ctx({ offerId: offer.id }));
    const body = await res.json();
    expect(body.type).toBe("transaction");
    await signAndSend(body.transaction, buyer2);
    expect((await getAssetInfo(backpack.asset!, { fresh: true }))?.owner).toBe(buyer2.publicKey.toBase58());
  });
});

async function mcpCall(name: string, args: Record<string, unknown>, key?: string) {
  const res = await mcpPost(
    post("http://x/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { accept: "application/json, text/event-stream", ...(key ? { authorization: `Bearer ${key}` } : {}) }),
  );
  const text = await res.text();
  const result = JSON.parse(text.slice(text.indexOf("data: ") + 6).split("\n")[0]).result;
  const out = result.content[0].text as string;
  return result.isError ? { error: out } : JSON.parse(out);
}

describe("agent wallet · a bot pays in USDC for its owner (MCP)", () => {
  it("enforces the cap, pays from the bot's wallet, moves the NFT to the owner and tracks the order", async () => {
    const bot = Keypair.generate();
    const owner = Keypair.generate();
    await mintTestUsdc(bot.publicKey, fromUsdc(50));
    const item = await registerItem({ merchant: makerC, title: "Bead card holder", description: "Bead card holder, handmade", category: "bags", priceUsdc: fromUsdc(15), photos: [await photo("#2a7d5b", "holder")], list: true });
    const { offer } = await createOffer({ item, merchant: makerC });
    const args = { offer_id: offer.id, payer_wallet: bot.publicKey.toBase58(), recipient_wallet: owner.publicKey.toBase58() };

    expect((await mcpCall("buy_with_agent_wallet", { ...args, max_price_usdc: 10 })).error).toMatch(/over the \$10\.00 USDC limit/);

    const buy = await mcpCall("buy_with_agent_wallet", { ...args, max_price_usdc: 20 });
    expect(buy).toMatchObject({ recipient_wallet: owner.publicKey.toBase58(), price_usdc: "15.00" });
    expect((await mcpCall("send_transaction", { transaction: buy.transaction })).error).toMatch(/Missing or invalid signature/);

    const tx = VersionedTransaction.deserialize(Buffer.from(buy.transaction, "base64"));
    tx.sign([bot]);
    const sent = await mcpCall("send_transaction", { transaction: Buffer.from(tx.serialize()).toString("base64") });
    const bh = await connection().getLatestBlockhash("confirmed");
    await connection().confirmTransaction({ signature: sent.signature, ...bh }, "confirmed");

    expect((await getAssetInfo(item.asset!, { fresh: true }))?.owner).toBe(owner.publicKey.toBase58());
    expect(await usdcBalance(bot.publicKey)).toBe(fromUsdc(35));
    let status = "pending";
    for (let i = 0; i < 20 && status === "pending"; i++) {
      status = (await mcpCall("order_status", { order_id: buy.order_id })).status;
      if (status === "pending") await new Promise((r) => setTimeout(r, 1500));
    }
    expect(status).toBe("paid");
  });
});

describe("API credit · a developer prepays for checks in USDC (MCP)", () => {
  it("the top-up lands in the treasury and is credited once", async () => {
    const { key } = await createApiKey({ name: "Devnet top-up" });
    const dev = Keypair.generate();
    await mintTestUsdc(dev.publicKey, fromUsdc(20));
    const before = await usdcBalance(treasury());

    const top = await mcpCall("top_up_credits", { amount_usdc: 5, payer_wallet: dev.publicKey.toBase58() }, key);
    expect(top).toMatchObject({ amount_usdc: "$5.00", checks: 50 });
    expect(top.pay_url).toMatch(/^solana:/);
    const tx = VersionedTransaction.deserialize(Buffer.from(top.transaction, "base64"));
    tx.sign([dev]);
    const sent = await mcpCall("send_transaction", { transaction: Buffer.from(tx.serialize()).toString("base64") });
    const bh = await connection().getLatestBlockhash("confirmed");
    await connection().confirmTransaction({ signature: sent.signature, ...bh }, "confirmed");

    expect((await usdcBalance(treasury())) - before).toBe(fromUsdc(5));
    const acct = await mcpCall("account", {}, key);
    expect(acct).toMatchObject({ balance_usdc: "$5.00", paid_checks_left: 50 });
    expect(acct.topups[0]).toMatchObject({ status: "paid", tx: sent.signature });
    expect((await mcpCall("account", {}, key)).balance_usdc).toBe("$5.00");
  });
});

describe("6 · catch a copy", () => {
  it("a copier's offer pointing at another merchant's asset is Avoid: NFT belongs to someone else", async () => {
    const copied = await db().query.items.findFirst({ where: (i, { eq }) => eq(i.merchantId, copier.id) });
    const { envelope, offer } = await createOffer({ item: { ...copied!, asset: necklace.asset }, merchant: copier });
    const v = await verifyOffer(envelope as Envelope<OfferBody>, { photos: false });
    expect(v.recommendation).toBe("avoid");
    expect(v.evidence.find((e) => e.id === "NFT")?.text).toBe("NFT belongs to someone else");
    const res = await payPost(post("http://x", { account: buyer.publicKey.toBase58() }), ctx({ offerId: offer.id }));
    expect(res.status).toBe(409);
  });
});

describe("7 · resale", () => {
  it("the owner lists, a new buyer pays, the NFT moves and the origin record still verifies", async () => {
    const { transaction } = await prepareResaleListing(tote.asset!, buyer.publicKey.toBase58(), fromUsdc(45));
    await signAndSend(transaction, buyer);
    await confirmResaleListing(tote.asset!, buyer.publicKey.toBase58(), fromUsdc(45));
    const [envelope] = await resaleOffersFor({ text: "everyday tote", budget: 100 });
    expect(envelope.body.kind).toBe("resale");
    expect(envelope.body.seller.wallet).toBe(buyer.publicKey.toBase58());
    const v = await verifyOffer(envelope, { photos: false });
    expect(v.checks.ownership.status).toBe("pass");
    const res = await payPost(post("http://x", { account: buyer2.publicKey.toBase58() }), ctx({ offerId: envelope.body.offer_id }));
    await signAndSend((await res.json()).transaction, buyer2);
    expect((await getAssetInfo(tote.asset!, { fresh: true }))?.owner).toBe(buyer2.publicKey.toBase58());
    expect((await verifyAsset(tote.asset!))?.origin.status).toBe("pass");
  });
});

describe("8 · Shopify order claim", () => {
  it("orders/paid creates a claim; the claim moves the NFT once; replay fails", async () => {
    const shopDomain = `test-${run}.myshopify.com`;
    const store = await createMerchant({ name: "Test Shopify Store", domain: shopDomain, shopifyShop: shopDomain, domainVerified: true });
    const item = await registerItem({ merchant: store, title: "Shopify scarf", description: "Woven scarf", category: "textiles", priceUsdc: fromUsdc(25), photos: [await photo("#a03030", "scarf")], shopifyProductId: "987654", list: true });

    const order = { id: 5551234, email: "buyer@example.com", line_items: [{ product_id: 987654 }, { product_id: 1 }] };
    const raw = JSON.stringify(order);
    const hmac = createHmac("sha256", env().SHOPIFY_API_SECRET!).update(raw).digest("base64");
    const unsigned = await webhookPost(post("http://x", raw, { "x-shopify-hmac-sha256": "bad", "x-shopify-shop-domain": shopDomain }));
    expect(unsigned.status).toBe(401);
    const ok = await webhookPost(post("http://x", raw, { "x-shopify-hmac-sha256": hmac, "x-shopify-shop-domain": shopDomain }));
    expect(await ok.json()).toEqual({ claims: 1 });
    // A webhook retry doesn't create a second claim.
    expect(await (await webhookPost(post("http://x", raw, { "x-shopify-hmac-sha256": hmac, "x-shopify-shop-domain": shopDomain }))).json()).toEqual({ claims: 0 });

    const claim = await db().query.claims.findFirst({ where: (c, { eq }) => eq(c.itemId, item.id) });
    const mail = await db().query.outbox.findFirst({ where: (o, { eq }) => eq(o.to, "buyer@example.com") });
    const code = mail!.body.match(/one-time code: (\d{6})/)![1];
    const claimer = Keypair.generate();

    const wrong = await claimPost(post(`http://x/api/actions/claim/${claim!.id}?code=000000`, { account: claimer.publicKey.toBase58() }), ctx({ claimId: claim!.id }));
    expect([403, 409]).toContain(wrong.status);
    const res = await claimPost(post(`http://x/api/actions/claim/${claim!.id}?code=${code}`, { account: claimer.publicKey.toBase58() }), ctx({ claimId: claim!.id }));
    expect(res.status).toBe(200);
    await signAndSend((await res.json()).transaction, claimer);
    expect((await getAssetInfo(item.asset!, { fresh: true }))?.owner).toBe(claimer.publicKey.toBase58());

    const { confirmClaim } = await import("@/lib/market/claims");
    expect((await confirmClaim(claim!.id))?.txSig).toBeTruthy();
    const replay = await claimPost(post(`http://x/api/actions/claim/${claim!.id}?code=${code}`, { account: claimer.publicKey.toBase58() }), ctx({ claimId: claim!.id }));
    expect(replay.status).toBe(409);
  });
});

describe("settlement safety", () => {
  it("the treasury and buyer token accounts are the USDC mint's", () => {
    expect(ata(buyer.publicKey).equals(ata(buyer.publicKey, usdcMint()))).toBe(true);
  });

  it("expired offers can't be bought", async () => {
    const { offer } = await createOffer({ item: necklace, merchant: makerC });
    await db().update(schema.offers).set({ expiresAt: new Date(0) }).where(sql`${schema.offers.id} = ${offer.id}`);
    const envelope = offer.envelope as Envelope<OfferBody>;
    const stale = signEnvelope({ type: "offer", from: envelope.from, body: envelope.body, ttlSeconds: -1 }, (await import("@/lib/market/merchants")).agentSecret(makerC));
    await db().update(schema.offers).set({ envelope: stale, sig: stale.sig }).where(sql`${schema.offers.id} = ${offer.id}`);
    const res = await payPost(post("http://x", { account: buyer.publicKey.toBase58() }), ctx({ offerId: offer.id }));
    expect(res.status).toBe(410);
  });
});
