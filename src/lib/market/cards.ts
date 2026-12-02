// Card payments for makers' items, through Stripe Connect.
//
// The maker connects a Stripe account once. A buyer pays by card; Stripe sends the price to the maker's
// account and keeps the protocol fee for VeriChainX (a destination charge), so VeriChainX never holds the
// maker's money. Card buyers don't need a crypto wallet: when Stripe confirms the payment (webhook), the
// ownership NFT moves from the maker's vault to the wallet VeriChainX holds for the buyer's email, and they
// see it by signing in with that email, the same custody Shopify buyers get.
//
// A payment that can't be fulfilled (the item sold meanwhile, the NFT moved) is refunded in full.
import { Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { z } from "zod";

import { db, schema } from "@/db";
import { canonicalJson, memoText, sha256Hex } from "../canonical";
import { appUrl, env, feePayer, settlementKey } from "../env";
import { HttpError } from "../http";
import { sendMail } from "../mail";
import { feeFor, formatUsdc } from "../money";
import { getAssetInfo, transferInstruction, type AssetInfo } from "../solana/assets";
import { memoInstruction } from "../solana/memo";
import { claimInstructions, sendAsService } from "../solana/settlement";
import { emailHash } from "./claims";
import { holderFor, holderKeypair } from "./holders";
import type { Merchant } from "./merchants";
import { getOffer } from "./offers";
import { checkOfferPurchasable, type Order } from "./purchase";


// What this module needs from Stripe, so tests can stand in for it.
export type StripeLike = {
  paymentIntents: {
    create: (p: Stripe.PaymentIntentCreateParams, o?: Stripe.RequestOptions) => Promise<Pick<Stripe.PaymentIntent, "id" | "client_secret">>;
    retrieve: (id: string) => Promise<Pick<Stripe.PaymentIntent, "id" | "client_secret" | "status">>;
  };
  refunds: { create: (p: Stripe.RefundCreateParams, o?: Stripe.RequestOptions) => Promise<{ id: string }> };
  accounts: {
    create: (p: Stripe.AccountCreateParams) => Promise<Pick<Stripe.Account, "id">>;
    retrieve: (id: string) => Promise<Pick<Stripe.Account, "id" | "charges_enabled" | "details_submitted">>;
  };
  accountLinks: { create: (p: Stripe.AccountLinkCreateParams) => Promise<{ url: string }> };
};

export type CardDeps = {
  stripe?: StripeLike;
  asset?: (address: string) => Promise<AssetInfo | null>;
  send?: (ixs: TransactionInstruction[], signers: Keypair[]) => Promise<string>;
};

let client: Stripe | undefined;

export const cardsConfigured = () => Boolean(env().STRIPE_SECRET_KEY && env().STRIPE_PUBLISHABLE_KEY && env().STRIPE_WEBHOOK_SECRET);

export function stripe(): Stripe {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new HttpError("Card payments aren't set up", 503);
  client ??= new Stripe(key);
  return client;
}

const fresh = (a: string) => getAssetInfo(a, { fresh: true });
const send = (ixs: TransactionInstruction[], signers: Keypair[]) => sendAsService(ixs, feePayer(), signers);

// USDC is a dollar token: 6-decimal base units to cents, rounded down so a card never pays more.
export const usdcToCents = (units: bigint) => Number(units / 10_000n);

// A card payment in progress holds the item this long before someone else may start one.
const HOLD_MS = 30 * 60_000;

const Email = z.email("Enter a valid email address").max(254);

// Whether an offer can be paid by card, and for how much.
export async function cardQuote(offerId: string) {
  const offer = await getOffer(offerId);
  if (!offer) throw new HttpError("Offer not found", 404);
  const merchant = offer.merchantId ? await db().query.merchants.findFirst({ where: eq(schema.merchants.id, offer.merchantId) }) : null;
  const item = await db().query.items.findFirst({ where: eq(schema.items.id, offer.itemId) });
  const why = !cardsConfigured()
    ? "Card payments aren't set up yet."
    : offer.kind !== "primary" || !merchant
      ? "Resales are paid in USDC only."
      : !merchant.stripeAccountId || !merchant.stripeChargesEnabled
        ? "This maker doesn't take cards yet."
        : item?.status !== "listed"
          ? "This item isn't for sale."
          : usdcToCents(offer.priceUsdc) < 50
            ? "This is below the card minimum of $0.50."
            : null;
  return {
    available: why === null,
    reason: why,
    amount_cents: usdcToCents(offer.priceUsdc),
    currency: "usd",
    title: item?.title ?? null,
    seller: merchant?.name ?? null,
  };
}

// Starts a card payment: an order held for the buyer's email, and a PaymentIntent that pays the maker.
export async function startCardPayment(offerId: string, rawEmail: unknown, deps: CardDeps = {}) {
  const email = Email.parse(typeof rawEmail === "string" ? rawEmail.trim() : rawEmail);
  const quote = await cardQuote(offerId);
  if (!quote.available) throw new HttpError(quote.reason ?? "Card payment isn't available", 409);
  const offer = (await getOffer(offerId))!;
  const merchant = (await db().query.merchants.findFirst({ where: eq(schema.merchants.id, offer.merchantId!) }))!;
  await checkOfferPurchasable(offer, deps.asset ?? fresh);
  const s = deps.stripe ?? stripe();
  const buyer = emailHash(email);

  // One card payment at a time per item. The same buyer coming back gets their open payment again.
  const open = await db().query.orders.findFirst({
    where: and(eq(schema.orders.asset, offer.asset), eq(schema.orders.status, "pending"), eq(schema.orders.payment, "card"), gt(schema.orders.createdAt, new Date(Date.now() - HOLD_MS))),
  });
  if (open && open.buyerEmailHash !== buyer) throw new HttpError("Someone is paying for this item right now. Try again in a few minutes.", 409);
  if (open?.stripePaymentIntent) {
    const pi = await s.paymentIntents.retrieve(open.stripePaymentIntent);
    if (pi.client_secret && pi.status !== "canceled" && pi.status !== "succeeded") return payload(open, pi.client_secret, quote.amount_cents);
  }

  const holder = await holderFor(buyer);
  const fee = feeFor(offer.priceUsdc, env().PROTOCOL_FEE_BPS);
  const [order] = await db()
    .insert(schema.orders)
    .values({
      offerId: offer.id,
      buyerWallet: holder.wallet,
      sellerWallet: offer.sellerWallet,
      asset: offer.asset,
      amountUsdc: offer.priceUsdc,
      feeUsdc: fee,
      reference: `card:${randomUUID()}`,
      payment: "card",
      buyerEmailHash: buyer,
      events: [{ s: "pending", at: new Date().toISOString(), note: "card" }],
    })
    .returning();

  const pi = await s.paymentIntents.create(
    {
      amount: quote.amount_cents,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      application_fee_amount: usdcToCents(fee),
      transfer_data: { destination: merchant.stripeAccountId! },
      receipt_email: email,
      description: `${quote.title} from ${merchant.name} (VeriChainX)`,
      metadata: { order_id: order.id, offer_id: offer.id, asset: offer.asset },
    },
    { idempotencyKey: `order-${order.id}` },
  );
  await db().update(schema.orders).set({ stripePaymentIntent: pi.id }).where(eq(schema.orders.id, order.id));
  return payload(order, pi.client_secret!, quote.amount_cents);
}

const payload = (order: Order, clientSecret: string, amountCents: number) => ({
  order_id: order.id,
  order_url: appUrl(`/orders/${order.id}`),
  client_secret: clientSecret,
  publishable_key: env().STRIPE_PUBLISHABLE_KEY!,
  amount_cents: amountCents,
  currency: "usd",
});

const appendEvent = (ev: { s: string; note?: string; sig?: string }) =>
  sql`${schema.orders.events} || ${JSON.stringify([{ ...ev, at: new Date().toISOString() }])}::jsonb`;

// Stripe says the card was charged. Moves the NFT to the buyer's held wallet and marks the order paid,
// once, however many times the webhook arrives. If the item can't be delivered, refunds the buyer.
export async function fulfillCardPayment(
  pi: Pick<Stripe.PaymentIntent, "id" | "amount" | "amount_received" | "currency" | "status" | "receipt_email">,
  deps: CardDeps = {},
) {
  const order = await db().query.orders.findFirst({ where: eq(schema.orders.stripePaymentIntent, pi.id) });
  if (!order || order.payment !== "card" || pi.status !== "succeeded") return { outcome: "ignored" as const };
  if (order.status !== "pending") {
    // Already handled; or someone bought the item with USDC while this card payment was going through.
    if (order.status === "failed" && !order.events.some((e) => e.s === "refunded")) return refund(order, "The item sold to someone else first.", deps);
    return { outcome: "already" as const, order };
  }
  if (pi.currency !== "usd" || pi.amount_received !== usdcToCents(order.amountUsdc)) {
    return refund(order, "The amount charged didn't match the order.", deps);
  }

  // Take the order (so a repeated webhook can't move the NFT twice), then deliver.
  const [taken] = await db()
    .update(schema.orders)
    .set({ status: "paid", events: appendEvent({ s: "paid", note: "card" }) })
    .where(and(eq(schema.orders.id, order.id), eq(schema.orders.status, "pending")))
    .returning();
  if (!taken) return { outcome: "already" as const, order };

  const offer = await getOffer(order.offerId);
  // Until the NFT has moved, any problem means the buyer can't get the item: refund them.
  let sig: string, itemId: string, holderId: string;
  try {
    if (!offer) throw new HttpError("Offer not found", 404);
    // The price was fixed when the payment started, so the offer having expired since doesn't matter;
    // the item must still be for sale and its NFT still in the maker's vault, listed for settlement.
    const item = await db().query.items.findFirst({ where: eq(schema.items.id, offer.itemId) });
    const merchant = offer.merchantId ? await db().query.merchants.findFirst({ where: eq(schema.merchants.id, offer.merchantId) }) : null;
    if (!item || item.status !== "listed") throw new HttpError("The item is no longer for sale", 409);
    const asset = await (deps.asset ?? fresh)(order.asset);
    if (!asset || asset.owner !== merchant?.vaultWallet) throw new HttpError("The maker no longer holds the item", 409);
    if (asset.transferDelegate !== settlementKey().publicKey.toBase58()) throw new HttpError("The item isn't listed for settlement", 409);
    const holder = (await db().query.holders.findFirst({ where: eq(schema.holders.wallet, order.buyerWallet) }))!;
    const kp = holderKeypair(holder);
    const ixs = claimInstructions({
      feePayer: feePayer().publicKey,
      settlement: settlementKey().publicKey,
      claimer: new PublicKey(order.buyerWallet),
      asset,
      memo: { t: "order", o: order.id, asset: order.asset, s: "paid", h: sha256Hex(canonicalJson({ order: order.id, payment: "card", intent: pi.id, to: order.buyerWallet })) },
    });
    sig = await (deps.send ?? send)(ixs, [settlementKey(), kp]);
    itemId = item.id;
    holderId = holder.id;
  } catch (err) {
    return refund({ ...taken, status: "paid" }, `Couldn't register the item to you: ${(err as Error).message}`, deps);
  }

  // The NFT is the buyer's now, so the sale stands: never refund past this point. If recording it
  // fails, the error reaches the webhook (Stripe retries; the order is already taken) and the logs.
  await db().update(schema.orders).set({ txSig: sig, events: appendEvent({ s: "delivered-nft", sig }) }).where(eq(schema.orders.id, order.id));
  await db().update(schema.items).set({ status: "sold", heldFor: holderId }).where(eq(schema.items.id, itemId));
  await db().update(schema.resaleListings).set({ active: 0 }).where(eq(schema.resaleListings.asset, order.asset));
  // Any USDC order still open for this item can no longer settle.
  await db().update(schema.orders).set({ status: "failed" }).where(and(eq(schema.orders.asset, order.asset), eq(schema.orders.status, "pending")));
  const done = { ...taken, txSig: sig };
  if (pi.receipt_email) await mailCardReceipt(done, pi.receipt_email).catch(() => {});
  return { outcome: "fulfilled" as const, order: done };
}

// Gives the whole payment back, the maker's part and the fee, and records why.
async function refund(order: Order, why: string, deps: CardDeps) {
  const s = deps.stripe ?? stripe();
  const r = await s.refunds.create({ payment_intent: order.stripePaymentIntent!, reverse_transfer: true, refund_application_fee: true, metadata: { order_id: order.id } });
  await db()
    .update(schema.orders)
    .set({ status: "failed", events: appendEvent({ s: "refunded", note: `${why} (refund ${r.id})` }) })
    .where(eq(schema.orders.id, order.id));
  return { outcome: "refunded" as const, reason: why };
}

// The buyer's receipt for a card order that went through, with how to see what they own.
export async function mailCardReceipt(order: Order, email: string) {
  const offer = await getOffer(order.offerId);
  const item = offer && (await db().query.items.findFirst({ where: eq(schema.items.id, offer.itemId) }));
  await sendMail(
    email,
    `You bought ${item?.title ?? "an item"}`,
    [
      `You paid ${formatUsdc(order.amountUsdc)} by card for ${item?.title ?? "your item"}.`,
      "",
      "It's registered to you: its ownership record is kept for this email address, so there's no app or wallet to set up.",
      `See it any time by signing in with this email: ${appUrl("/mine")}`,
      `Order: ${appUrl(`/orders/${order.id}`)}`,
    ].join("\n"),
  );
}

// MARK: Refunds after a sale

// A completed card sale can be given back. The money goes back to the buyer (the maker's part is taken
// back from their Stripe account, and the VeriChainX fee is returned too), and the ownership record
// goes back to the maker's vault, so the two never disagree. That's only possible while VeriChainX still
// holds the record for the buyer; once they've moved it to their own wallet, it can't be taken back.

const SOLD = ["paid", "shipped", "delivered"] as const;

// Where the item's ownership record is now, for a card order.
async function recordFor(order: Order, deps: CardDeps) {
  const item = await db().query.items.findFirst({ where: eq(schema.items.asset, order.asset) });
  const holder = await db().query.holders.findFirst({ where: eq(schema.holders.wallet, order.buyerWallet) });
  const asset = await (deps.asset ?? fresh)(order.asset);
  return { item, holder, asset, held: Boolean(holder && asset?.owner === holder.wallet) };
}

// Moves the record from the buyer's held wallet back to the maker's vault. Safe to repeat.
async function returnToMaker(order: Order, deps: CardDeps) {
  const offer = await getOffer(order.offerId);
  const merchant = offer?.merchantId ? await db().query.merchants.findFirst({ where: eq(schema.merchants.id, offer.merchantId) }) : null;
  if (!merchant) throw new HttpError("The maker of this item is gone", 404);
  const { item, holder, asset, held } = await recordFor(order, deps);
  if (asset?.owner === merchant.vaultWallet) {
    if (item) await db().update(schema.items).set({ heldFor: null, status: "delisted" }).where(eq(schema.items.id, item.id));
    return { sig: null };
  }
  if (!held || !holder || !asset || !item) throw new HttpError("The buyer has moved the ownership record to their own wallet, so it can't be returned", 409);
  const kp = holderKeypair(holder);
  const ixs = [
    transferInstruction({ asset, authority: kp.publicKey, payer: feePayer().publicKey, newOwner: new PublicKey(merchant.vaultWallet) }),
    memoInstruction(memoText({ t: "order", o: order.id, asset: order.asset, s: "refunded", h: sha256Hex(canonicalJson({ order: order.id, to: merchant.vaultWallet })) })),
  ];
  const sig = await (deps.send ?? send)(ixs, [kp]);
  // Back with the maker, unlisted: they list it again when they want to.
  await db().update(schema.items).set({ heldFor: null, status: "delisted" }).where(eq(schema.items.id, item.id));
  await db().update(schema.orders).set({ events: appendEvent({ s: "returned-nft", sig }) }).where(eq(schema.orders.id, order.id));
  return { sig };
}

// Returns the record, and if that fails says so on the order instead of failing the refund (the money
// has already gone back). Trying the refund again retries just the return.
async function returnRecorded(order: Order, deps: CardDeps) {
  try {
    return { returned: true, ...(await returnToMaker(order, deps)) };
  } catch (err) {
    const why = (err as Error).message;
    await db().update(schema.orders).set({ events: appendEvent({ s: "return-failed", note: why }) }).where(eq(schema.orders.id, order.id));
    return { returned: false, problem: why };
  }
}

// The maker refunds a card sale from their dashboard. A shipped order needs `returned`: the maker
// confirming the item came back.
export async function refundCardOrder(merchantId: string, orderId: string, opts: { returned?: boolean; reason?: string } = {}, deps: CardDeps = {}) {
  const order = await db().query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  const offer = order && (await getOffer(order.offerId));
  if (!order || offer?.merchantId !== merchantId) throw new HttpError("Order not found", 404);
  if (order.payment !== "card") throw new HttpError("Only card orders can be refunded here; USDC payments settle on chain", 409);

  // Already refunded: only the record's return may be left to do.
  if (order.status === "refunded") {
    const { item } = await recordFor(order, deps);
    if (!item?.heldFor) throw new HttpError("This order has already been refunded", 409);
    return { refunded: true, ...(await returnRecorded(order, deps)) };
  }
  if (!SOLD.includes(order.status as (typeof SOLD)[number])) throw new HttpError(`A ${order.status} order can't be refunded`, 409);
  if (order.status !== "paid" && !opts.returned) throw new HttpError("This order has shipped. Refund it once the item is back with you", 409);
  // Refuse before any money moves if the record can't come back.
  const { held, asset } = await recordFor(order, deps);
  if (!held) {
    const offerMerchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.id, merchantId) });
    if (asset?.owner !== offerMerchant?.vaultWallet) {
      throw new HttpError("The buyer has moved the ownership record to their own wallet, so it can't be returned. If you still want to give the money back, refund it in your Stripe Dashboard", 409);
    }
  }

  // Take the order so the refund happens once, then refund through Stripe.
  const [taken] = await db()
    .update(schema.orders)
    .set({ status: "refunded" })
    .where(and(eq(schema.orders.id, order.id), eq(schema.orders.status, order.status)))
    .returning();
  if (!taken) throw new HttpError("This order just changed; reload and try again", 409);
  let r: { id: string };
  try {
    r = await (deps.stripe ?? stripe()).refunds.create(
      { payment_intent: order.stripePaymentIntent!, reverse_transfer: true, refund_application_fee: true, reason: "requested_by_customer", metadata: { order_id: order.id, by: "maker" } },
      { idempotencyKey: `refund-${order.id}` },
    );
  } catch (err) {
    await db().update(schema.orders).set({ status: order.status }).where(eq(schema.orders.id, order.id));
    throw new HttpError(`Stripe didn't refund it: ${(err as Error).message}`, 502);
  }
  const note = `Refunded by the maker${opts.reason ? `: ${opts.reason}` : ""} (refund ${r.id})`;
  await db().update(schema.orders).set({ events: appendEvent({ s: "refunded", note }) }).where(eq(schema.orders.id, order.id));
  return { refunded: true, ...(await returnRecorded(taken, deps)) };
}

// Stripe says a charge was refunded. Refunds made here are already recorded; one made in the Stripe
// Dashboard is applied the same way, so the ownership record follows the money.
export async function chargeRefunded(charge: Pick<Stripe.Charge, "payment_intent" | "refunded" | "amount_refunded" | "currency">, deps: CardDeps = {}) {
  const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!pi) return { outcome: "ignored" as const };
  const order = await db().query.orders.findFirst({ where: eq(schema.orders.stripePaymentIntent, pi) });
  if (!order) return { outcome: "ignored" as const };
  if (!charge.refunded) {
    // A partial refund (a discount, say) leaves the sale standing.
    const note = `Partly refunded in Stripe: ${(charge.amount_refunded / 100).toFixed(2)} ${charge.currency.toUpperCase()}`;
    await db().update(schema.orders).set({ events: appendEvent({ s: "partial-refund", note }) }).where(eq(schema.orders.id, order.id));
    return { outcome: "partial" as const };
  }
  const [taken] = await db()
    .update(schema.orders)
    .set({ status: "refunded", events: appendEvent({ s: "refunded", note: "Refunded in full from the Stripe Dashboard" }) })
    .where(and(eq(schema.orders.id, order.id), inArray(schema.orders.status, [...SOLD])))
    .returning();
  if (!taken) return { outcome: "already" as const };
  return { outcome: "refunded" as const, ...(await returnRecorded(taken, deps)) };
}

// MARK: Makers connecting Stripe

// The link a maker follows to connect (or finish connecting) their Stripe account.
export async function connectLink(merchant: Merchant, deps: CardDeps = {}) {
  const s = deps.stripe ?? stripe();
  let accountId = merchant.stripeAccountId;
  if (!accountId) {
    const account = await s.accounts.create({
      type: "express",
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: { name: merchant.name, url: merchant.domain ? `https://${merchant.domain}` : undefined },
      metadata: { merchant_id: merchant.id },
    });
    accountId = account.id;
    await db().update(schema.merchants).set({ stripeAccountId: accountId }).where(eq(schema.merchants.id, merchant.id));
  }
  const link = await s.accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    refresh_url: appUrl("/merchant?stripe=retry"),
    return_url: appUrl("/merchant?stripe=done"),
  });
  return link.url;
}

// Asks Stripe whether the maker's account can take card payments yet, and records it.
export async function syncConnectedAccount(accountId: string, deps: CardDeps = {}) {
  const account = await (deps.stripe ?? stripe()).accounts.retrieve(accountId);
  await db().update(schema.merchants).set({ stripeChargesEnabled: account.charges_enabled }).where(eq(schema.merchants.stripeAccountId, accountId));
  return { connected: true, charges_enabled: account.charges_enabled, details_submitted: account.details_submitted };
}
