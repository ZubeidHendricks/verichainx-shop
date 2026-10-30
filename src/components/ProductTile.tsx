"use client";

import { LABEL, labelColor, type Item } from "./items";
import { ScoreSeal } from "./ScoreSeal";

export function ProductTile({ item, index, onOpen }: { item: Item; index: number; onOpen: (i: Item) => void }) {
  return (
    <button type="button" className="tile reveal" data-label={item.label} style={{ animationDelay: `${Math.min(index, 12) * 45}ms` }} onClick={() => onOpen(item)}>
      <div className="tile-photo">
        {item.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.photo} alt="" loading="lazy" />
        ) : (
          <div className="h-full w-full bg-[var(--vellum)]" />
        )}
        <span className="absolute left-2.5 top-2.5 rounded-full shadow-sm">
          <ScoreSeal score={item.scorecard.overall} label={item.label} size={48} />
        </span>
        {item.kind === "maker" && (
          <span className="eyebrow absolute right-2.5 top-2.5 rounded-full bg-[var(--ink)] px-2 py-1 !text-[0.625rem] !text-[var(--sheet)]">NFT</span>
        )}
      </div>
      <div className="grid gap-0.5 px-0.5">
        <p className="eyebrow" style={{ color: labelColor(item.label) }}>
          {LABEL[item.label]}
          {item.dropship === "likely" && <span className="text-[var(--ink-soft)]"> · Dropshipped</span>}
        </p>
        <h3 className="line-clamp-2 font-semibold leading-snug">{item.title}</h3>
        <p className="truncate text-sm text-[var(--ink-soft)]">
          {item.domain ?? item.seller}
          {item.rating && ` · ${item.rating.value.toFixed(1)}★ (${item.rating.count.toLocaleString("en-US")})`}
        </p>
        <p className="mt-1 flex items-baseline gap-2">
          <span className="numeral text-2xl">{item.price}</span>
          {item.kind === "maker" && <span className="mono text-[var(--ink-soft)]">USDC</span>}
          {item.was && <span className="mono text-[var(--muted)] line-through">{item.was}</span>}
        </p>
      </div>
    </button>
  );
}
