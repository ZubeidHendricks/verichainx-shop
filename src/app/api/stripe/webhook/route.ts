import type Stripe from "stripe";

import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { chargeRefunded, fulfillCardPayment, stripe, syncConnectedAccount } from "@/lib/market/cards";
import { eq, sql } from "drizzle-orm";

// Stripe's events. Only signed events are believed; the signature covers the raw body.
export async function POST(req: Request) {
  const secret = env().STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "Card payments aren't set up" }, { status: 503 });
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, req.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return Response.json({ error: "Bad signature" }, { status: 400 });
  }

  switch (event.type) {
    case "payment_intent.succeeded":
      await fulfillCardPayment(event.data.object);
      break;
    case "payment_intent.payment_failed": {
      const pi = event.data.object;
      const note = pi.last_payment_error?.message ?? "card declined";
      await db()
        .update(schema.orders)
        .set({ events: sql`${schema.orders.events} || ${JSON.stringify([{ s: "card-failed", at: new Date().toISOString(), note }])}::jsonb` })
        .where(eq(schema.orders.stripePaymentIntent, pi.id));
      break;
    }
    case "charge.refunded":
      await chargeRefunded(event.data.object);
      break;
    case "charge.dispute.created": {
      // The buyer disputed the charge with their bank. Recorded on the order for follow-up.
      const dispute = event.data.object;
      const pi = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
      if (pi) {
        await db()
          .update(schema.orders)
          .set({ events: sql`${schema.orders.events} || ${JSON.stringify([{ s: "disputed", at: new Date().toISOString(), note: dispute.reason }])}::jsonb` })
          .where(eq(schema.orders.stripePaymentIntent, pi));
      }
      break;
    }
    case "account.updated":
      await syncConnectedAccount(event.data.object.id);
      break;
  }
  return Response.json({ received: true });
}
