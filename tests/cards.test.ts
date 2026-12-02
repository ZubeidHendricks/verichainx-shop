import { Keypair } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { closeDb, db, schema } from "@/db";
import { settlementKey } from "@/lib/env";
import { cardQuote, chargeRefunded, fulfillCardPayment, refundCardOrder, startCardPayment, usdcToCents, type CardDeps, type StripeLike } from "@/lib/market/cards";
import { emailHash } from "@/lib/market/claims";
import { createMerchant } from "@/lib/market/merchants";
import { createOffer } from "@/lib/market/offers";
import type { AssetInfo } from "@/lib/solana/assets";

// Card payments run against a stand-in for Stripe: no network, no keys. What matters here is what we ask
// Stripe to do (who gets paid, the fee, refunds) and that the NFT moves once, only after a real charge.

afterAll(async () => {
  await closeDb();
});

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function fakeStripe() {
  const calls = { intents: [] as { params: Record<string, unknown>; key?: string }[], refunds: [] as Record<string, unknown>[], refundKeys: [] as (string | undefined)[] };
  let n = 0;
  const prefix = `pi_${uniq().replace(/-/g, "")}`;
  const pi = (i: number) => `${prefix}_${i}`;
  const stripe: StripeLike = {
    paymentIntents: {
      create: async (params, opts) => {
        calls.intents.push({ params: params as unknown as Record<string, unknown>, key: opts?.idempotencyKey });
        n++;
        return { id: pi(n), client_secret: `${pi(n)}_secret` };
      },
      retrieve: async (id) => ({ id, client_secret: `${id}_secret`, status: "requires_payment_method" as const }),
    },
    refunds: {
      create: async (p, o) => {
        calls.refunds.push(p as unknown as Record<string, unknown>);
        calls.refundKeys.push(o?.idempotencyKey);
        return { id: `re_${calls.refunds.length}` };
      },
    },
    accounts: {
      create: async () => ({ id: "acct_test" }),
      retrieve: async (id) => ({ id, charges_enabled: true, details_submitted: true }),
    },
    accountLinks: { create: async () => ({ url: "https://connect.stripe.com/setup/test" }) },
  };
  return { stripe, calls, pi };
}

// A maker with a listed item: the NFT in their vault, listed for settlement.
async function listedItem(opts: { connected?: boolean; price?: bigint } = {}) {
  const merchant = await createMerchant({ name: `Card maker ${uniq()}`, domain: `cards-${uniq()}.example` });
  if (opts.connected !== false) {
    await db().update(schema.merchants).set({ stripeAccountId: `acct_${uniq()}`, stripeChargesEnabled: true }).where(eq(schema.merchants.id, merchant.id));
  }
  const m = (await db().query.merchants.findFirst({ where: eq(schema.merchants.id, merchant.id) }))!;
  const asset = Keypair.generate().publicKey.toBase58();
  const [item] = await db()
    .insert(schema.items)
    .values({ merchantId: m.id, title: "Hand-thrown mug", priceUsdc: opts.price ?? 42_500_000n, photos: [], asset, status: "listed" })
    .returning();
  const { offer } = await createOffer({ item, merchant: m });
  const info = { address: asset, owner: m.vaultWallet, name: "mug", uri: "", collection: Keypair.generate().publicKey.toBase58(), transferDelegate: settlementKey().publicKey.toBase58(), attributes: {} } as AssetInfo;
  return { merchant: m, item, offer, info };
}

const succeeded = (id: string, cents: number, email = "buyer@example.com") => ({ id, amount: cents, amount_received: cents, currency: "usd", status: "succeeded" as const, receipt_email: email });

describe("card payments", () => {
  it("is only offered for makers whose Stripe account can take charges", async () => {
    const off = await listedItem({ connected: false });
    expect(await cardQuote(off.offer.id)).toMatchObject({ available: false, reason: "This maker doesn't take cards yet." });
    const on = await listedItem();
    expect(await cardQuote(on.offer.id)).toMatchObject({ available: true, amount_cents: 4250, currency: "usd" });
    expect(usdcToCents(1_234_567n)).toBe(123);
  });

  it("pays the maker through Stripe, less the fee, and holds the item for the buyer's email", async () => {
    const { merchant, offer, info } = await listedItem();
    const { stripe, calls, pi } = fakeStripe();
    const email = `buyer-${uniq()}@example.com`;
    const r = await startCardPayment(offer.id, ` ${email} `, { stripe, asset: async () => info });
    expect(r).toMatchObject({ client_secret: `${pi(1)}_secret`, amount_cents: 4250, currency: "usd" });
    expect(calls.intents[0].params).toMatchObject({
      amount: 4250,
      currency: "usd",
      application_fee_amount: 42, // 1% protocol fee
      transfer_data: { destination: merchant.stripeAccountId },
      receipt_email: email,
    });
    expect(calls.intents[0].key).toBe(`order-${r.order_id}`);
    const order = (await db().query.orders.findFirst({ where: eq(schema.orders.id, r.order_id) }))!;
    const holder = (await db().query.holders.findFirst({ where: eq(schema.holders.emailHash, emailHash(email)) }))!;
    expect(order).toMatchObject({ payment: "card", status: "pending", stripePaymentIntent: pi(1), buyerWallet: holder.wallet });

    // Someone else can't start paying for the same item meanwhile; the same buyer gets their payment back.
    await expect(startCardPayment(offer.id, `other-${uniq()}@example.com`, { stripe, asset: async () => info })).rejects.toMatchObject({ status: 409 });
    expect((await startCardPayment(offer.id, email, { stripe, asset: async () => info })).order_id).toBe(r.order_id);
    expect(calls.intents).toHaveLength(1);
  });

  it("registers the item once Stripe confirms the charge, however often the webhook comes", async () => {
    const { item, offer, info } = await listedItem();
    const { stripe, calls, pi } = fakeStripe();
    const r = await startCardPayment(offer.id, `buyer-${uniq()}@example.com`, { stripe, asset: async () => info });
    const sent: string[][] = [];
    const sig = `sig-card-${uniq()}`;
    const deps: CardDeps = { stripe, asset: async () => info, send: async (_ixs, signers) => (sent.push(signers.map((s) => s.publicKey.toBase58())), sig) };

    const first = await fulfillCardPayment(succeeded(pi(1), 4250), deps);
    expect(first).toMatchObject({ outcome: "fulfilled" });
    const order = (await db().query.orders.findFirst({ where: eq(schema.orders.id, r.order_id) }))!;
    expect(order).toMatchObject({ status: "paid", txSig: sig });
    // The settlement key moves it out of the vault; the held wallet signs the memo as the new owner.
    expect(sent).toEqual([[settlementKey().publicKey.toBase58(), order.buyerWallet]]);
    const sold = (await db().query.items.findFirst({ where: eq(schema.items.id, item.id) }))!;
    expect(sold.status).toBe("sold");
    expect(sold.heldFor).not.toBeNull();

    expect((await fulfillCardPayment(succeeded(pi(1), 4250), deps)).outcome).toBe("already");
    expect(sent).toHaveLength(1);
    expect(calls.refunds).toHaveLength(0);
  });

  it("refunds in full when the item can't be delivered or the amount is wrong", async () => {
    const a = await listedItem();
    const { stripe, calls, pi } = fakeStripe();
    await startCardPayment(a.offer.id, `buyer-${uniq()}@example.com`, { stripe, asset: async () => a.info });
    // The NFT left the vault (sold elsewhere) before the card cleared.
    const gone: CardDeps = { stripe, asset: async () => ({ ...a.info, owner: Keypair.generate().publicKey.toBase58() }), send: async () => "never" };
    const r1 = await fulfillCardPayment(succeeded(pi(1), 4250), gone);
    expect(r1).toMatchObject({ outcome: "refunded" });
    expect(calls.refunds[0]).toMatchObject({ payment_intent: pi(1), reverse_transfer: true, refund_application_fee: true });

    const b = await listedItem();
    const s2 = fakeStripe();
    await startCardPayment(b.offer.id, `buyer-${uniq()}@example.com`, { stripe: s2.stripe, asset: async () => b.info });
    const r2 = await fulfillCardPayment(succeeded(s2.pi(1), 100), { stripe: s2.stripe, asset: async () => b.info, send: async () => "never" });
    expect(r2).toMatchObject({ outcome: "refunded", reason: "The amount charged didn't match the order." });
  });

  it("never refunds once the item has moved to the buyer, even if recording it fails", async () => {
    const first = await listedItem();
    const second = await listedItem();
    const s1 = fakeStripe();
    const s2 = fakeStripe();
    const sig = `sig-dup-${uniq()}`;
    await startCardPayment(first.offer.id, `buyer-${uniq()}@example.com`, { stripe: s1.stripe, asset: async () => first.info });
    await startCardPayment(second.offer.id, `buyer-${uniq()}@example.com`, { stripe: s2.stripe, asset: async () => second.info });
    expect(await fulfillCardPayment(succeeded(s1.pi(1), 4250), { stripe: s1.stripe, asset: async () => first.info, send: async () => sig })).toMatchObject({ outcome: "fulfilled" });
    // The second NFT moves, then saving its (here, clashing) signature fails: the error surfaces, no refund.
    await expect(fulfillCardPayment(succeeded(s2.pi(1), 4250), { stripe: s2.stripe, asset: async () => second.info, send: async () => sig })).rejects.toThrow();
    expect(s2.calls.refunds).toHaveLength(0);
  });

  it("ignores payments it didn't start and charges that didn't succeed", async () => {
    const { stripe } = fakeStripe();
    expect((await fulfillCardPayment(succeeded(`pi_unknown_${uniq()}`, 100), { stripe })).outcome).toBe("ignored");
    const { offer, info } = await listedItem();
    const s = fakeStripe();
    await startCardPayment(offer.id, `buyer-${uniq()}@example.com`, { stripe: s.stripe, asset: async () => info });
    expect((await fulfillCardPayment({ ...succeeded(s.pi(1), 4250), status: "processing" }, { stripe: s.stripe })).outcome).toBe("ignored");
  });
});

// A completed card sale: the record sits in the wallet held for the buyer. `where` tracks where the
// record is on chain, so the stand-in for the chain follows each move.
async function soldByCard() {
  const listed = await listedItem();
  const fake = fakeStripe();
  const where = { owner: listed.info.owner };
  const signers: string[][] = [];
  const deps: CardDeps = {
    stripe: fake.stripe,
    asset: async () => ({ ...listed.info, owner: where.owner }),
    send: async (_ixs, keys) => {
      signers.push(keys.map((k) => k.publicKey.toBase58()));
      return `sig-${uniq()}`;
    },
  };
  const r = await startCardPayment(listed.offer.id, `buyer-${uniq()}@example.com`, deps);
  await fulfillCardPayment(succeeded(fake.pi(1), 4250), deps);
  const order = (await db().query.orders.findFirst({ where: eq(schema.orders.id, r.order_id) }))!;
  where.owner = order.buyerWallet;
  signers.length = 0;
  return { ...listed, ...fake, deps, where, signers, order };
}

const statusOf = async (id: string) => (await db().query.orders.findFirst({ where: eq(schema.orders.id, id) }))!.status;

describe("card refunds", () => {
  it("lets the maker refund an unshipped sale: money back, record back to the maker, once", async () => {
    const s = await soldByCard();
    // A successful move puts the record in the maker's vault.
    const deps: CardDeps = {
      ...s.deps,
      send: async (ixs, keys) => {
        s.where.owner = s.merchant.vaultWallet;
        return s.deps.send!(ixs, keys);
      },
    };
    expect(await refundCardOrder(s.merchant.id, s.order.id, { reason: "changed their mind" }, deps)).toMatchObject({ refunded: true, returned: true });
    expect(s.calls.refunds[0]).toMatchObject({ payment_intent: s.pi(1), reverse_transfer: true, refund_application_fee: true });
    expect(s.calls.refundKeys[0]).toBe(`refund-${s.order.id}`);
    // The held wallet signs the record back over (the fee payer is added by the sender).
    expect(s.signers).toEqual([[s.order.buyerWallet]]);
    const order = (await db().query.orders.findFirst({ where: eq(schema.orders.id, s.order.id) }))!;
    expect(order.status).toBe("refunded");
    expect(order.events.map((e) => e.s)).toEqual(expect.arrayContaining(["refunded", "returned-nft"]));
    expect(await db().query.items.findFirst({ where: eq(schema.items.id, s.item.id) })).toMatchObject({ status: "delisted", heldFor: null });

    // Stripe's own refund event for it changes nothing, and it can't be refunded twice.
    expect(await chargeRefunded({ payment_intent: s.pi(1), refunded: true, amount_refunded: 4250, currency: "usd" }, deps)).toMatchObject({ outcome: "already" });
    await expect(refundCardOrder(s.merchant.id, s.order.id, {}, deps)).rejects.toMatchObject({ status: 409 });
    expect(s.calls.refunds).toHaveLength(1);
  });

  it("needs the item back once shipped, and only the maker can refund", async () => {
    const s = await soldByCard();
    await db().update(schema.orders).set({ status: "shipped" }).where(eq(schema.orders.id, s.order.id));
    await expect(refundCardOrder(s.merchant.id, s.order.id, {}, s.deps)).rejects.toThrow(/once the item is back/);
    const other = await createMerchant({ name: `Other ${uniq()}`, domain: `other-${uniq()}.example` });
    await expect(refundCardOrder(other.id, s.order.id, { returned: true }, s.deps)).rejects.toMatchObject({ status: 404 });
    expect(s.calls.refunds).toHaveLength(0);
    expect(await refundCardOrder(s.merchant.id, s.order.id, { returned: true }, s.deps)).toMatchObject({ refunded: true });
  });

  it("refuses before refunding when the buyer has taken the record to their own wallet", async () => {
    const s = await soldByCard();
    s.where.owner = Keypair.generate().publicKey.toBase58();
    await expect(refundCardOrder(s.merchant.id, s.order.id, {}, s.deps)).rejects.toThrow(/Stripe Dashboard/);
    expect(s.calls.refunds).toHaveLength(0);
    expect(await statusOf(s.order.id)).toBe("paid");
  });

  it("applies a full refund made in the Stripe Dashboard, and only notes a partial one", async () => {
    const s = await soldByCard();
    expect(await chargeRefunded({ payment_intent: s.pi(1), refunded: false, amount_refunded: 500, currency: "usd" }, s.deps)).toMatchObject({ outcome: "partial" });
    expect(await statusOf(s.order.id)).toBe("paid");

    expect(await chargeRefunded({ payment_intent: s.pi(1), refunded: true, amount_refunded: 4250, currency: "usd" }, s.deps)).toMatchObject({ outcome: "refunded", returned: true });
    expect(s.calls.refunds).toHaveLength(0); // Stripe had already refunded it
    expect(s.signers).toEqual([[s.order.buyerWallet]]);
    expect(await statusOf(s.order.id)).toBe("refunded");
  });

  it("keeps the refund when returning the record fails, and retries just the return", async () => {
    const s = await soldByCard();
    const failing: CardDeps = {
      ...s.deps,
      send: async () => {
        throw new Error("network down");
      },
    };
    expect(await refundCardOrder(s.merchant.id, s.order.id, {}, failing)).toMatchObject({ refunded: true, returned: false, problem: "network down" });
    const order = (await db().query.orders.findFirst({ where: eq(schema.orders.id, s.order.id) }))!;
    expect(order.status).toBe("refunded");
    expect(order.events.at(-1)).toMatchObject({ s: "return-failed", note: "network down" });

    expect(await refundCardOrder(s.merchant.id, s.order.id, {}, s.deps)).toMatchObject({ refunded: true, returned: true });
    expect(s.calls.refunds).toHaveLength(1);
  });
});
