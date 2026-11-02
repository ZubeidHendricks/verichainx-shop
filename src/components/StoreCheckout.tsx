"use client";

import { useState } from "react";

import type { StoreCheckout as Checkout } from "@/lib/market/shopify-checkout";

type Props = { domain: string; storeDomain: string; variantId: string; currency: string; checkoutUrl: string };

const EMPTY = { email: "", first_name: "", last_name: "", street_address: "", extended_address: "", address_locality: "", address_region: "", postal_code: "", address_country: "US" };

// For Shopify store items: opens the checkout on the store with the shopper's address, shows the
// delivered price, then hands over to the store's prefilled checkout to pay with Shop Pay or a card.
export function StoreCheckout({ domain, storeDomain, variantId, currency, checkoutUrl }: Props) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [marketing, setMarketing] = useState(false);
  const [noSharing, setNoSharing] = useState(true);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: "POST" | "PATCH", body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/store-checkout", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "The store didn't open a checkout");
      setCheckout(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function start(e: React.FormEvent) {
    e.preventDefault();
    const { email, ...address } = form;
    send("POST", {
      store_domain: storeDomain,
      variant_id: variantId,
      currency,
      email,
      address: { ...address, address_country: address.address_country.toUpperCase(), extended_address: address.extended_address || undefined, address_region: address.address_region || undefined },
      consent: { marketing, share_data: !noSharing },
    });
  }

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  if (!open) {
    return (
      <>
        <button className="btn btn-primary" onClick={() => setOpen(true)}>
          Get the delivered price
        </button>
        <p className="text-xs text-[var(--ink-soft)]">
          Shipping, tax and discounts from {domain}, then you pay on its checkout with Shop Pay or a card. There&apos;s no ownership NFT.{" "}
          <a className="underline" href={checkoutUrl} target="_blank" rel="noreferrer">
            Go straight to the store ↗
          </a>
        </p>
      </>
    );
  }

  if (checkout) {
    const t = checkout.totals;
    const pay = checkout.payment_options.includes("Shop Pay") ? "Shop Pay or a card" : checkout.payment_options.join(" or ") || "the store's checkout";
    return (
      <div className="raised grid gap-3 p-4">
        <p className="font-semibold">Delivered price from {domain}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          {checkout.items.map((i) => (
            <Row key={i.title} label={`${i.title}${i.quantity > 1 ? ` × ${i.quantity}` : ""}`} value={i.price} />
          ))}
          {t.discount && <Row label={checkout.discounts.join(", ") || "Discount"} value={`−${t.discount}`} />}
          <Row label="Shipping" value={t.shipping ?? "At checkout"} />
          <Row label="Tax" value={t.tax ?? "At checkout"} />
          {t.duty && <Row label="Duty" value={t.duty} />}
          <dt className="mt-1 border-t border-[var(--rule)] pt-1 font-semibold">Total</dt>
          <dd className="numeral mt-1 border-t border-[var(--rule)] pt-1 text-right text-lg">{t.total}</dd>
        </dl>

        {checkout.shipping_options.length > 1 && (
          <fieldset className="grid gap-1.5 text-sm" disabled={busy}>
            <legend className="mb-1 font-semibold">Shipping</legend>
            {checkout.shipping_options.map((o) => (
              <label key={o.id} className="flex items-baseline gap-2">
                <input
                  type="radio"
                  name="shipping"
                  checked={o.selected}
                  onChange={() => send("PATCH", { store_domain: checkout.store_domain, checkout_id: checkout.checkout_id, shipping_option_id: o.id })}
                />
                <span className="flex-1">
                  {o.title}
                  {o.delivery && <span className="text-[var(--ink-soft)]"> · {o.delivery}</span>}
                </span>
                <span className="mono">{o.price}</span>
              </label>
            ))}
          </fieldset>
        )}

        {error && <p className="text-sm text-[var(--fail)]">{error}</p>}
        <a className="btn btn-primary" href={checkout.continue_url} target="_blank" rel="noreferrer">
          Pay on {domain} ↗
        </a>
        <p className="text-xs text-[var(--ink-soft)]">
          Your address and email are filled in. You review and pay with {pay} on the store&apos;s checkout; VeriChainX never sees your card.
          {checkout.policies.length > 0 && (
            <>
              {" "}
              {checkout.policies.map((p, i) => (
                <span key={p.type}>
                  {i > 0 && " · "}
                  <a className="underline" href={p.url} target="_blank" rel="noreferrer">
                    {p.type.replace(/_/g, " ")}
                  </a>
                </span>
              ))}
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <form className="raised grid gap-3 p-4" onSubmit={start}>
      <p className="font-semibold">Where should {domain} ship it?</p>
      <Field label="Email" type="email" value={form.email} onChange={set("email")} autoComplete="email" />
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name" value={form.first_name} onChange={set("first_name")} autoComplete="given-name" />
        <Field label="Last name" value={form.last_name} onChange={set("last_name")} autoComplete="family-name" />
      </div>
      <Field label="Street address" value={form.street_address} onChange={set("street_address")} autoComplete="address-line1" />
      <Field label="Apartment, suite (optional)" value={form.extended_address} onChange={set("extended_address")} autoComplete="address-line2" required={false} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="City" value={form.address_locality} onChange={set("address_locality")} autoComplete="address-level2" />
        <Field label="State or province" value={form.address_region} onChange={set("address_region")} autoComplete="address-level1" required={false} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Postal code" value={form.postal_code} onChange={set("postal_code")} autoComplete="postal-code" />
        <Field label="Country code" value={form.address_country} onChange={set("address_country")} autoComplete="country" maxLength={2} minLength={2} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={noSharing} onChange={(e) => setNoSharing(e.target.checked)} />
        Don&apos;t let the store sell or share my data
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
        Send me marketing from {domain}
      </label>
      {error && <p className="text-sm text-[var(--fail)]">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Asking the store…" : "Get the delivered price"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <p className="text-xs text-[var(--ink-soft)]">These details go to {domain} to price delivery and fill in its checkout. VeriChainX doesn&apos;t store them.</p>
    </form>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-[var(--ink-soft)]">{label}</dt>
      <dd className="mono text-right">{value}</dd>
    </>
  );
}

function Field({ label, required = true, ...props }: { label: string; required?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="grid gap-1 text-sm font-semibold">
      {label}
      <input className="field" required={required} {...props} />
    </label>
  );
}
