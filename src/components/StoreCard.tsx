"use client";

import type { StoreOffer } from "@/lib/agent/buyer";
import { formatPrice } from "@/lib/market/shopify-catalog";
import { ScoreCard } from "./ScoreCard";
import { Hallmark } from "./Hallmark";

const LABEL: Record<StoreOffer["recommendation"], string> = {
  recommended: "Recommended store",
  caution: "Caution",
  avoid: "Avoid",
  excluded: "Unverified",
};

const dot = (ok: boolean | null) => (ok === true ? "var(--pass)" : ok === false ? "var(--fail)" : "var(--muted)");

// A real product from a Shopify store. No ownership NFT: the shopper buys on the store's own checkout.
export function StoreCard({ s, index }: { s: StoreOffer; index: number }) {
  const bad = s.recommendation === "avoid";
  const age = s.check.domain_age_years;
  const ring = [
    "shopify store",
    s.store.public_domain.endsWith(".myshopify.com") ? "no own domain" : age !== null ? `domain ${Math.floor(age)}y` : "domain age ?",
    s.check.dropship.level === "likely" ? "dropshipped" : s.check.partner ? "verichainx maker" : "no nft",
  ];
  return (
    <article
      className="sheet reveal grid gap-4 p-4 sm:grid-cols-[148px_1fr_auto]"
      style={{ animationDelay: `${index * 70}ms`, borderColor: bad ? "color-mix(in srgb, var(--fail) 35%, var(--rule))" : undefined }}
    >
      <div className="relative">
        {s.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.photo} alt="" className="aspect-square w-full rounded-md object-cover sm:w-[148px]" style={bad ? { filter: "grayscale(0.6)" } : undefined} />
        ) : (
          <div className="aspect-square w-full rounded-md bg-[var(--vellum)] sm:w-[148px]" />
        )}
        <span className="eyebrow absolute left-2 top-2 rounded bg-[var(--sheet)] px-1.5 py-0.5 !text-[0.6875rem]">#{s.rank}</span>
      </div>

      <div className="min-w-0">
        <p className={`eyebrow label-${s.recommendation}`}>{LABEL[s.recommendation]}</p>
        <h3 className="mt-1 text-lg font-semibold leading-snug">{s.title}</h3>
        <p className="text-sm text-[var(--ink-soft)]">
          {s.store.name}
          <span className="mono"> · {s.store.public_domain}</span>
          {s.variant_title && <span> · {s.variant_title}</span>}
          {s.rating && (
            <span>
              {" "}
              · {s.rating.value.toFixed(1)}★ ({s.rating.count.toLocaleString("en-US")})
            </span>
          )}
        </p>
        <p className="mt-2 text-[0.9375rem]">{s.reason}</p>
        <ScoreCard card={s.scorecard} />

        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-semibold">Checks ({s.check.evidence.length})</summary>
          <ul className="mt-2 grid gap-1.5 text-sm">
            {s.check.evidence.map((e, i) => (
              <li key={`${e.id}-${i}`} className="flex gap-2">
                <span aria-hidden className="mt-[0.45rem] h-2 w-2 shrink-0 rounded-full" style={{ background: dot(e.ok) }} />
                <span>
                  <span className="mono text-[var(--ink-soft)]">{e.id}</span> {e.text}
                  {e.source && (
                    <>
                      {" "}
                      <a className="link text-[var(--ink-soft)]" href={e.source} target="_blank" rel="noreferrer">
                        view ↗
                      </a>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </div>

      <div className="flex flex-row items-center justify-between gap-4 sm:flex-col sm:items-end sm:justify-start">
        <Hallmark id={s.id.replace(/[^a-z0-9]/gi, "")} mark={s.recommendation} ring={ring} size={96} animate />
        <div className="flex flex-col items-end gap-2">
          <p className="display text-3xl">{formatPrice(s.price_minor, s.currency)}</p>
          {s.list_price_minor && <p className="mono -mt-1 text-[var(--ink-soft)] line-through">{formatPrice(s.list_price_minor, s.currency)}</p>}
          {bad ? (
            <p className="max-w-[11rem] text-right text-sm text-[var(--fail)]">Not recommended: {s.reason}.</p>
          ) : (
            <a className="btn btn-primary" href={s.checkout_url} target="_blank" rel="noreferrer">
              Buy on {s.store.public_domain} ↗
            </a>
          )}
          <p className="max-w-[13rem] text-right text-xs text-[var(--ink-soft)]">Checkout on the store. No ownership NFT.</p>
          {s.url && (
            <a className="link text-sm" href={s.url} target="_blank" rel="noreferrer">
              Product page ↗
            </a>
          )}
        </div>
      </div>
    </article>
  );
}
