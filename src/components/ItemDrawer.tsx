"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { BuyButton } from "./BuyButton";
import { Hallmark, ringFor } from "./Hallmark";
import { LABEL, labelColor, type Item } from "./items";
import { ScoreCard } from "./ScoreCard";
import { StoreCheckout } from "./StoreCheckout";

const dot = (ok: boolean | null) => (ok === true ? "var(--pass)" : ok === false ? "var(--fail)" : "var(--muted)");

// The full report for one result: why it got its label, the scorecard, every check, and how to buy.
export function ItemDrawer({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (item && !d.open) d.showModal();
    if (!item && d.open) d.close();
  }, [item]);

  const evidence = item?.maker?.verification?.evidence ?? item?.store?.check.evidence ?? [];
  const blocked = item ? item.label === "avoid" || item.label === "excluded" : false;
  const ring = item?.maker
    ? ringFor(item.maker.verification)
    : item?.store
      ? ["shopify store", item.store.check.domain_age_years !== null ? `domain ${Math.floor(item.store.check.domain_age_years)}y` : "domain age ?", item.dropship === "likely" ? "dropshipped" : "no nft"]
      : [];

  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label={item ? item.title : "Item details"}
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop lands on the dialog itself.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {item && (
        <div className="grid gap-5 p-5 pb-10">
          <div className="flex items-center justify-between">
            <p className="eyebrow">{item.kind === "maker" ? "VeriChainX maker · ownership NFT" : "Shopify store · no NFT"}</p>
            <button className="btn btn-ghost !min-h-9 !px-3" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>

          <div className="relative overflow-hidden rounded-[var(--radius)] bg-[var(--sheet)]">
            {item.photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.photo} alt="" className="aspect-[4/3] w-full object-cover" />
            )}
            <div className="absolute bottom-3 right-3">
              <Hallmark id={`d${item.key.replace(/[^a-z0-9]/gi, "")}`} mark={item.label} ring={ring} size={92} animate />
            </div>
          </div>

          <div className="grid gap-1">
            <p className="eyebrow" style={{ color: labelColor(item.label) }}>
              {LABEL[item.label]}
              {item.dropship === "likely" && " · likely dropshipped"}
            </p>
            <h2 className="display text-3xl">{item.title}</h2>
            <p className="text-[var(--ink-soft)]">
              {item.seller}
              {item.domain && <span className="mono"> · {item.domain}</span>}
              {item.variant && ` · ${item.variant}`}
            </p>
            <p className="mt-2 flex items-baseline gap-2">
              <span className="numeral text-4xl">{item.price}</span>
              {item.kind === "maker" && <span className="mono text-[var(--ink-soft)]">USDC</span>}
              {item.was && <span className="mono text-[var(--muted)] line-through">{item.was}</span>}
            </p>
          </div>

          <div className="grid gap-2">
            {blocked ? (
              <p className="raised p-3 text-sm text-[var(--fail)]">Buying is blocked: {item.reason}.</p>
            ) : item.maker ? (
              <>
                <BuyButton offerId={item.maker.offer.offer_id} label="Buy" />
                <p className="text-xs text-[var(--ink-soft)]">One signature in your wallet: USDC to the maker, and the ownership NFT to you, in the same transaction.</p>
              </>
            ) : item.store ? (
              <StoreCheckout
                key={item.key}
                domain={item.domain ?? item.store.store.public_domain}
                storeDomain={item.store.store.domain}
                variantId={item.store.variant_id}
                currency={item.store.currency}
                checkoutUrl={item.store.checkout_url}
              />
            ) : null}
          </div>

          <section className="raised grid gap-2 p-4">
            <h3 className="font-semibold">Why</h3>
            <p>{item.reason}</p>
            <ScoreCard card={item.scorecard} />
          </section>

          <section className="raised p-4">
            <h3 className="font-semibold">Checks ({evidence.length})</h3>
            <ul className="mt-2 grid gap-2 text-sm">
              {evidence.map((e, i) => (
                <li key={`${e.id}-${i}`} className="flex gap-2.5">
                  <span aria-hidden className="mt-[0.4rem] h-2 w-2 shrink-0 rounded-full" style={{ background: dot(e.ok) }} />
                  <span>
                    {e.text}{" "}
                    {e.source && (
                      <a className="link text-[var(--ink-soft)]" href={e.source} target="_blank" rel="noreferrer">
                        {item.kind === "maker" ? "on chain" : "view"} ↗
                      </a>
                    )}
                    <span className="mono ml-1 text-[var(--muted)]">{e.id}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <div className="flex flex-wrap gap-4 text-sm">
            {item.maker && (
              <Link className="link" href={`/i/${item.maker.offer.asset}`}>
                Item record
              </Link>
            )}
            {item.maker && !blocked && (
              <a className="link" href={item.maker.offer.blink_url} target="_blank" rel="noreferrer">
                Share as a Blink ↗
              </a>
            )}
            {item.store?.url && (
              <a className="link" href={item.store.url} target="_blank" rel="noreferrer">
                Product page ↗
              </a>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
