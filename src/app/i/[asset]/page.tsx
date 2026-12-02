import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { BuyButton } from "@/components/BuyButton";
import { CardButton } from "@/components/CardButton";
import { Hallmark } from "@/components/Hallmark";
import { ResalePanel } from "@/components/ResalePanel";
import { offerForAsset } from "@/lib/actions";
import { appUrl, cluster } from "@/lib/env";
import { activeResale } from "@/lib/market/resale";
import { formatUsdc, toUsdc } from "@/lib/money";
import { verifyAsset } from "@/lib/verify/asset";

export const metadata: Metadata = { title: "Item record · VeriChainX" };

const short = (s: string, n = 6) => `${s.slice(0, n)}…${s.slice(-n)}`;

const EVENT_LABEL: Record<string, string> = {
  mint: "Registered and minted",
  "origin": "Origin record anchored",
  cert: "Product certified",
  "order:paid": "Sold (USDC and NFT moved together)",
  "order:shipped": "Shipped",
  "order:delivered": "Delivered",
  claim: "Claimed by the buyer",
  list: "Listed for resale",
  delist: "Resale listing taken down",
  update: "Listing updated (settlement delegate changed)",
  failed: "Failed transaction",
};

async function ItemRecord({ params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params;
  const [v, offer, resale] = await Promise.all([verifyAsset(asset), offerForAsset(asset).catch(() => null), activeResale(asset)]);
  if (!v) notFound();
  const verified = v.origin.status === "pass";
  const ring = [
    v.merchant?.verified ? `${v.merchant.domain}` : "maker unverified",
    verified ? "origin anchored" : "origin fails",
    v.owner_label.includes("vault") ? "held by maker" : "privately owned",
  ];
  const marks = v.item?.fingerprint?.marks ?? [];

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10">
      <section className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="grid gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {v.item?.photos[0] && <img src={v.item.photos[0]} alt={v.item.title} className="aspect-square w-full rounded-[var(--radius)] object-cover" />}
          {v.item && v.item.photos.length > 1 && (
            <div className="grid grid-cols-4 gap-2">
              {v.item.photos.slice(1).map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p} src={p} alt="" className="aspect-square rounded-md object-cover" />
              ))}
            </div>
          )}
        </div>

        <div className="grid content-start gap-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow">{v.merchant ? `Made by ${v.merchant.name}` : "Item record"}</p>
              <h1 className="display mt-2 text-5xl">{v.item?.title ?? v.name}</h1>
            </div>
            <Hallmark id="item" mark={verified ? "recommended" : "avoid"} ring={ring} size={110} />
          </div>
          {v.item?.description && <p className="text-lg text-[var(--ink-soft)]">{v.item.description}</p>}

          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[0.9375rem]">
            <dt className="text-[var(--ink-soft)]">Owner</dt>
            <dd>
              {v.owner_label} <a className="mono link" href={`https://explorer.solana.com/address/${v.owner}?cluster=${cluster().name}`} target="_blank" rel="noreferrer">{short(v.owner)}</a>
            </dd>
            <dt className="text-[var(--ink-soft)]">Maker</dt>
            <dd>{v.merchant ? `${v.merchant.name}${v.merchant.verified ? ` · ${v.merchant.domain} verified` : " · domain not verified"}` : "Unknown"}</dd>
            <dt className="text-[var(--ink-soft)]">NFT</dt>
            <dd>
              <a className="mono link" href={v.explorer} target="_blank" rel="noreferrer">{short(v.asset)}</a>
            </dd>
            {v.item && (
              <>
                <dt className="text-[var(--ink-soft)]">Origin price</dt>
                <dd>{formatUsdc(v.item.price_units)} USDC</dd>
              </>
            )}
          </dl>

          {offer ? (
            <div className="sheet grid gap-3 p-4">
              <div className="flex items-baseline justify-between">
                <p className="eyebrow">{offer.kind === "resale" ? "Resale by the current owner" : "For sale by the maker"}</p>
                <p className="display text-3xl">{formatUsdc(offer.priceUsdc)}</p>
              </div>
              <BuyButton offerId={offer.id} label={`Buy for ${formatUsdc(offer.priceUsdc)} USDC`} />
              {offer.kind === "primary" && <CardButton offerId={offer.id} />}
              <p className="text-sm text-[var(--ink-soft)]">
                One signature: USDC to the seller, a 1% fee to the network, the NFT to you.{" "}
                <a className="link" href={`https://dial.to/?action=solana-action:${encodeURIComponent(appUrl(`/api/actions/item/${v.asset}`))}&cluster=${cluster().name}`} target="_blank" rel="noreferrer">
                  Open as a Blink ↗
                </a>
              </p>
            </div>
          ) : (
            <p className="sheet p-4 text-[var(--ink-soft)]">Not for sale right now.</p>
          )}
          <ResalePanel asset={v.asset} owner={v.owner} listedPrice={resale ? toUsdc(resale.priceUsdc).toFixed(2) : null} />
        </div>
      </section>

      <section className="grid gap-4" aria-labelledby="origin-h">
        <h2 id="origin-h" className="display text-3xl">Origin record</h2>
        <ul className="grid gap-2">
          {v.origin.evidence.map((e) => (
            <li key={e.id} className="flex gap-3">
              <span aria-hidden className="mt-2 h-2 w-2 shrink-0 rounded-full" style={{ background: e.ok ? "var(--pass)" : e.ok === false ? "var(--fail)" : "var(--muted)" }} />
              <span>
                {e.text}
                {e.source && (
                  <>
                    {" "}
                    <a className="link text-[var(--ink-soft)]" href={e.source} target="_blank" rel="noreferrer">memo ↗</a>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="mono break-all text-[var(--ink-soft)]">registration_hash {v.attributes.registration_hash}</p>
      </section>

      {v.certificate && (
        <section className="grid gap-4" aria-labelledby="cert-h">
          <h2 id="cert-h" className="display text-3xl">Certified product</h2>
          <p className="text-[var(--ink-soft)]">
            Unit {v.serial ? `#${v.serial} ` : ""}of a product VeriChainX&apos;s agent certified{v.certificate.barcode ? <> under barcode <span className="mono">{v.certificate.barcode}</span></> : null}, checked {v.certificate.checked_at.slice(0, 10)}. Its NFT was minted when it sold.
          </p>
          <ul className="grid gap-2">
            {[...v.certificate.evidence, ...v.certificate.checks.map((c) => ({ ...c, source: undefined as string | undefined }))].map((e) => (
              <li key={e.id} className="flex gap-3">
                <span aria-hidden className="mt-2 h-2 w-2 shrink-0 rounded-full" style={{ background: e.ok ? "var(--pass)" : e.ok === false ? "var(--fail)" : "var(--muted)" }} />
                <span>
                  {e.text}
                  {e.source && (
                    <>
                      {" "}
                      <a className="link text-[var(--ink-soft)]" href={e.source} target="_blank" rel="noreferrer">memo ↗</a>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {marks.length > 0 && (
        <section className="grid gap-4" aria-labelledby="marks-h">
          <div>
            <h2 id="marks-h" className="display text-3xl">Maker&apos;s marks</h2>
            <p className="text-[var(--ink-soft)]">
              Chosen at registration by {v.item?.fingerprint?.engine.features} and captured by {v.item?.fingerprint?.engine.segmentation}. Agents compare any listing against these.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {marks.map((m) => (
              <figure key={m.id} className="sheet overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.crop} alt={m.name} className="aspect-square w-full object-cover" />
                <figcaption className="p-2.5 text-sm">
                  <span className="mono text-[var(--brass)]">{m.id}</span> <span className="font-semibold">{m.name}</span>
                  <span className="mt-1 block text-[var(--ink-soft)]">{m.why}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <section className="grid gap-4" aria-labelledby="history-h">
        <h2 id="history-h" className="display text-3xl">On-chain history</h2>
        <ol className="grid gap-0 border-l-2 border-[var(--rule)] pl-5">
          {v.history.map((h) => (
            <li key={h.sig} className="relative pb-4">
              <span aria-hidden className="absolute -left-[1.6rem] top-1.5 h-3 w-3 rounded-full border-2 border-[var(--sheet)] bg-[var(--brass)]" />
              <p className="font-semibold">{EVENT_LABEL[h.kind] ?? h.kind}</p>
              <p className="text-sm text-[var(--ink-soft)]">
                {h.at ? new Date(h.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "pending"} ·{" "}
                <a className="mono link" href={h.url} target="_blank" rel="noreferrer">{short(h.sig, 8)}</a>
              </p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function ItemPage({ params }: PageProps<"/i/[asset]">) {
  return (
    <Suspense fallback={<p className="mx-auto max-w-6xl px-4 py-16 text-[var(--ink-soft)]">Reading the item from Solana…</p>}>
      <ItemRecord params={params} />
    </Suspense>
  );
}
