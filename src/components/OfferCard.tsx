"use client";

import Link from "next/link";

import type { RankedOffer } from "@/lib/agent/buyer";
import { BuyButton } from "./BuyButton";
import { ScoreCard } from "./ScoreCard";
import { Hallmark, ringFor } from "./Hallmark";

const LABEL: Record<RankedOffer["recommendation"], string> = {
  recommended: "Recommended",
  caution: "Caution",
  avoid: "Avoid",
  excluded: "Unverified seller",
};

const dot = (ok: boolean | null) => (ok === true ? "var(--pass)" : ok === false ? "var(--fail)" : "var(--muted)");

export function OfferCard({ o, index }: { o: RankedOffer; index: number }) {
  const v = o.verification;
  const buyable = o.recommendation === "recommended" || o.recommendation === "caution";
  const bad = !buyable;
  return (
    <article
      className="sheet reveal grid gap-4 p-4 sm:grid-cols-[148px_1fr_auto]"
      style={{ animationDelay: `${index * 70}ms`, borderColor: bad ? "color-mix(in srgb, var(--fail) 35%, var(--rule))" : undefined }}
    >
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={o.offer.photos[0]} alt="" className="aspect-square w-full rounded-md object-cover sm:w-[148px]" style={bad ? { filter: "grayscale(0.6)" } : undefined} />
        <span className="eyebrow absolute left-2 top-2 rounded bg-[var(--sheet)] px-1.5 py-0.5 !text-[0.6875rem]">#{o.rank}</span>
      </div>

      <div className="min-w-0">
        <p className={`eyebrow label-${o.recommendation}`}>{LABEL[o.recommendation]}</p>
        <h3 className="mt-1 text-lg font-semibold leading-snug">{o.offer.title}</h3>
        <p className="text-sm text-[var(--ink-soft)]">
          {o.offer.seller.name}
          {o.offer.seller.domain && <span className="mono"> · {o.offer.seller.domain}</span>}
          {o.offer.kind === "resale" && <span> · resale</span>}
        </p>
        <p className="mt-2 text-[0.9375rem]">{o.reason}</p>
        <ScoreCard card={o.scorecard} />
        {o.offer.pitch && !bad && <p className="mt-2 text-sm italic text-[var(--ink-soft)]">“{o.offer.pitch}”</p>}

        {v && (
          <details className="mt-3 group">
            <summary className="cursor-pointer text-sm font-semibold">
              Evidence ({v.evidence.length}) · product {v.product_score} · seller risk {v.seller_risk}
            </summary>
            <ul className="mt-2 grid gap-1.5 text-sm">
              {v.evidence.map((e, i) => (
                <li key={`${e.id}-${i}`} className="flex gap-2">
                  <span aria-hidden className="mt-[0.45rem] h-2 w-2 shrink-0 rounded-full" style={{ background: dot(e.ok) }} />
                  <span>
                    <span className="mono text-[var(--ink-soft)]">{e.id}</span> {e.text}
                    {e.source && (
                      <>
                        {" "}
                        <a className="link text-[var(--ink-soft)]" href={e.source} target="_blank" rel="noreferrer">
                          on chain ↗
                        </a>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <div className="flex flex-row items-center justify-between gap-4 sm:flex-col sm:items-end sm:justify-start">
        <Hallmark id={o.offer.offer_id} mark={o.recommendation} ring={ringFor(v)} size={96} animate />
        <div className="flex flex-col items-end gap-2">
          <p className="display text-3xl">${o.offer.price}</p>
          <p className="mono -mt-1 text-[var(--ink-soft)]">USDC</p>
          {buyable ? (
            <BuyButton offerId={o.offer.offer_id} label="Buy" />
          ) : (
            <p className="max-w-[11rem] text-right text-sm text-[var(--fail)]">Buying is blocked for this offer.</p>
          )}
          <div className="flex gap-3 text-sm">
            <Link className="link" href={`/i/${o.offer.asset}`}>
              Item record
            </Link>
            {buyable && (
              <a className="link" href={o.offer.blink_url} target="_blank" rel="noreferrer">
                Blink ↗
              </a>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
