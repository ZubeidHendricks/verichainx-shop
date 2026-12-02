"use client";

import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useEffect, useState } from "react";

import { api } from "@/lib/client/wallet-tx";

// Paying a maker's item by card. Card details go into Stripe's own form (an iframe from Stripe), never
// to VeriChainX. The order completes when Stripe's webhook confirms the charge, not when this page says so.

type Quote = { available: boolean; reason: string | null; amount_cents: number; currency: string };
type Start = { order_id: string; order_url: string; client_secret: string; publishable_key: string; amount_cents: number; currency: string };

const money = (cents: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);

let stripePromise: Promise<Stripe | null> | null = null;
const stripeFor = (key: string) => (stripePromise ??= loadStripe(key));

export function CardButton({ offerId }: { offerId: string }) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [start, setStart] = useState<Start | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Quote>(`/api/card/${offerId}`).then(setQuote).catch(() => setQuote(null));
  }, [offerId]);

  if (!quote?.available) return null;
  const price = money(quote.amount_cents, quote.currency);

  if (!open) {
    return (
      <button className="btn btn-ghost" onClick={() => setOpen(true)}>
        Pay by card · {price}
      </button>
    );
  }

  if (!start) {
    return (
      <form
        className="grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            setStart(await api<Start>(`/api/card/${offerId}`, { json: { email } }));
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor="card-email" className="text-sm font-semibold">
          Your email
        </label>
        <input id="card-email" className="field" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <p className="text-sm text-[var(--ink-soft)]">The item&apos;s ownership record is kept for this email, and your receipt goes to it. No wallet needed.</p>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Opening the payment…" : "Continue to payment"}
        </button>
        {error && (
          <p role="status" className="text-sm text-[var(--fail)]">
            {error}
          </p>
        )}
      </form>
    );
  }

  return (
    <Elements stripe={stripeFor(start.publishable_key)} options={{ clientSecret: start.client_secret }}>
      <PayForm start={start} email={email} />
    </Elements>
  );
}

function PayForm({ start, email }: { start: Start; email: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!stripe || !elements) return;
        setBusy(true);
        setError(null);
        // Stripe takes the buyer to their bank's check if needed, then to the order page.
        const { error } = await stripe.confirmPayment({
          elements,
          confirmParams: { return_url: start.order_url, receipt_email: email },
        });
        setError(error.message ?? "The payment didn't go through.");
        setBusy(false);
      }}
    >
      <PaymentElement options={{ defaultValues: { billingDetails: { email } } }} />
      <button className="btn btn-primary" disabled={!stripe || busy}>
        {busy ? "Paying…" : `Pay ${money(start.amount_cents, start.currency)}`}
      </button>
      {error && (
        <p role="status" className="text-sm text-[var(--fail)]">
          {error}
        </p>
      )}
      <p className="text-xs text-[var(--muted)]">Card details go to Stripe, never to VeriChainX. The maker is paid through Stripe.</p>
    </form>
  );
}
