"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { ShopResult } from "@/lib/agent/buyer";
import { api } from "@/lib/client/wallet-tx";
import { ItemDrawer } from "./ItemDrawer";
import { byTrust, fromMaker, fromStore, priceOf, type Item } from "./items";
import { ProductTile } from "./ProductTile";

const EXAMPLES = ["A black tracksuit", "Leather tote under $400", "Posture corrector", "Handmade necklace", "Running shoes, size 10"];

const CHECKS = [
  { title: "Seller identity", text: "Signed offers from verified domains and wallets" },
  { title: "Who holds the NFT", text: "The seller's wallet must hold the item's ownership NFT" },
  { title: "Store history", text: "Domain age, refund policy and real reviews" },
  { title: "Dropship and copies", text: "Supplier signs, replica wording and brand copies" },
];

const WORKING = [
  "Reading what you asked for",
  "Asking VeriChainX makers' agents",
  "Searching real Shopify stores",
  "Checking signatures and NFT owners on Solana",
  "Checking each store's domain, reviews and refund policy",
  "Looking for dropship signs",
  "Scoring authenticity, quality, value and delivery",
  "Ranking",
];

const TOOL_NAMES: Record<string, string> = {
  ask_shopper: "Asked you a question",
  discover_merchants: "Found merchant agents",
  request_offers: "Collected signed offers",
  search_stores: "Searched Shopify stores",
  check_store: "Checked a store",
  verify_seller: "Checked seller",
  verify_ownership: "Checked NFT owner",
  verify_item: "Checked origin and photos",
  assess_seller_risk: "Scored seller risk",
  present_recommendations: "Ranked results",
  prepare_purchase: "Prepared purchase",
};

type Entry = { role: "shopper"; text: string } | { role: "agent"; result: ShopResult };

export function ShopAgent() {
  const [message, setMessage] = useState("");
  const [thread, setThread] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<Item | null>(null);
  // What to bring into view: the progress while working, then the top of the agent's reply.
  const focusRef = useRef<HTMLElement | null>(null);
  const focusOn = (el: HTMLElement | null) => {
    if (el) focusRef.current = el;
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const last = [...thread].reverse().find((e): e is Extract<Entry, { role: "agent" }> => e.role === "agent")?.result;
  const asking = Boolean(last?.question) && !busy;
  const started = thread.length > 0 || busy;

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((n) => Math.min(n + 1, WORKING.length - 1)), 2600);
    return () => clearInterval(t);
  }, [busy]);

  useEffect(() => {
    if (thread.length) focusRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [thread.length, busy]);

  async function send(text: string) {
    const q = text.trim();
    if (q.length < 2 || busy) return;
    setMessage("");
    setThread((t) => [...t, { role: "shopper", text: q }]);
    setBusy(true);
    setTick(0);
    setError(null);
    try {
      const r = await api<ShopResult>("/api/agent/shop", { json: { message: q, session_id: last?.run_id } });
      setThread((t) => [...t, { role: "agent", result: r }]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  function reset() {
    setThread([]);
    setError(null);
    setMessage("");
    inputRef.current?.focus();
  }

  const composer = (
    <form
      className="composer raised flex items-end gap-2 p-2.5 pl-4"
      onSubmit={(e) => {
        e.preventDefault();
        send(message);
      }}
    >
      <label htmlFor="need" className="sr-only">
        {asking ? "Answer your agent" : "What are you looking for?"}
      </label>
      <textarea
        id="need"
        ref={inputRef}
        rows={started ? 1 : 2}
        className="min-h-11 flex-1 resize-none bg-transparent py-2.5 text-lg outline-none placeholder:text-[var(--muted)]"
        placeholder={asking ? "Type your answer, or tap one above" : started ? "Ask for something else" : "What are you looking for?"}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send(message);
          }
        }}
        maxLength={500}
        autoComplete="off"
      />
      <button className="btn btn-primary !h-11 !w-11 shrink-0 !p-0" disabled={busy || message.trim().length < 2} aria-label={asking ? "Answer" : "Ask my agent"}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
          <path d="M9 14V4M4.5 8.5L9 4l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </form>
  );

  if (!started) {
    return (
      <div className="mx-auto grid max-w-3xl gap-8 px-4 pb-16 pt-12 sm:pt-20">
        <div className="grid gap-4 text-center">
          <h1 className="display text-[clamp(2.5rem,6.4vw,4.25rem)]">
            Shop anything.
            <br />
            <span className="text-[var(--brass)]">Every seller checked.</span>
          </h1>
          <p className="mx-auto max-w-xl text-lg text-[var(--ink-soft)]">
            Your agent asks what you need, searches VeriChainX makers and real Shopify stores, and scores every result before you buy.
          </p>
        </div>
        {composer}
        <div className="flex flex-wrap justify-center gap-2" aria-label="Examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} className="chip" onClick={() => send(ex)}>
              {ex}
            </button>
          ))}
        </div>
        <ul className="mt-6 grid gap-3 sm:grid-cols-4" aria-label="What gets checked">
          {CHECKS.map((c) => (
            <li key={c.title} className="grid content-start gap-1 border-t border-[var(--rule)] pt-3">
              <p className="font-semibold">{c.title}</p>
              <p className="text-sm text-[var(--ink-soft)]">{c.text}</p>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 pb-40 pt-8">
      <ol className="grid gap-8" aria-label="Conversation with your agent" aria-live="polite">
        {thread.map((e, i) =>
          e.role === "shopper" ? (
            <li key={i} className="reveal flex justify-end">
              <p className="max-w-[36rem] rounded-[20px] rounded-br-md bg-[var(--ink)] px-4 py-2.5 text-[var(--sheet)]">{e.text}</p>
            </li>
          ) : (
            <li key={i} className="grid scroll-mt-24 gap-6" ref={i === thread.length - 1 && !busy ? focusOn : undefined}>
              <AgentTurn r={e.result} onPick={send} onOpen={setOpen} live={e.result === last && asking} />
            </li>
          ),
        )}
      </ol>

      {busy && (
        <div className="reveal flex scroll-mt-24 items-start gap-3" aria-live="polite" ref={focusOn}>
          <AgentMark spinning />
          <ol className="grid gap-1 pt-1.5 text-sm">
            {WORKING.slice(Math.max(0, tick - 2), tick + 1).map((w, i, a) => (
              <li key={w} className={i === a.length - 1 ? "text-[var(--ink)]" : "text-[var(--muted)]"}>
                {w}
                {i === a.length - 1 ? "…" : ""}
              </li>
            ))}
          </ol>
        </div>
      )}
      {busy && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4" aria-hidden>
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="grid gap-2">
              <div className="skeleton aspect-[4/5] rounded-[var(--radius)]" />
              <div className="skeleton h-3 w-1/3 rounded" />
              <div className="skeleton h-4 w-4/5 rounded" />
            </div>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="raised p-4 text-[var(--fail)]">
          {error}
        </p>
      )}

      <div className="fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[var(--vellum)] from-60% to-transparent pb-4 pt-8">
        <div className="mx-auto grid max-w-3xl gap-2 px-4">
          {composer}
          {!busy && (
            <button className="link justify-self-center text-sm text-[var(--ink-soft)]" onClick={reset}>
              Start a new search
            </button>
          )}
        </div>
      </div>

      <ItemDrawer item={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function AgentMark({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden className={`shrink-0 ${spinning ? "animate-spin [animation-duration:3s] motion-reduce:animate-none" : ""}`}>
      <circle cx="17" cy="17" r="15.5" fill="none" stroke="var(--brass)" strokeWidth="1.5" strokeDasharray="2.5 2.5" />
      <circle cx="17" cy="17" r="11" fill="var(--ink)" />
      {!spinning && <path d="M12.5 17.3l3 3 6-6.4" fill="none" stroke="var(--sheet)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

type View = "all" | "maker" | "store";

function AgentTurn({ r, onPick, onOpen, live }: { r: ShopResult; onPick: (text: string) => void; onOpen: (i: Item) => void; live: boolean }) {
  const [view, setView] = useState<View>("all");
  const [sort, setSort] = useState<"trust" | "price">("trust");
  const items = useMemo(() => [...r.offers.map(fromMaker), ...r.stores.map(fromStore)], [r]);
  const shown = useMemo(
    () => items.filter((i) => view === "all" || i.kind === view).sort(sort === "trust" ? byTrust : (a, b) => priceOf(a) - priceOf(b)),
    [items, view, sort],
  );
  const counts = { all: items.length, maker: r.offers.length, store: r.stores.length };

  return (
    <>
      <div className="reveal flex max-w-3xl items-start gap-3">
        <AgentMark />
        <div className="grid gap-3 pt-1">
          <p className="whitespace-pre-line text-lg leading-relaxed">{r.answer}</p>
          {r.question && live && (
            <div className="flex flex-wrap gap-2" aria-label="Quick answers">
              {r.question.options.map((o) => (
                <button key={o} className="chip" onClick={() => onPick(o)}>
                  {o}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <section className="grid gap-4" aria-label="Results">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
              {(
                [
                  ["all", "All"],
                  ["maker", "VeriChainX makers"],
                  ["store", "Shopify stores"],
                ] as const
              ).map(([k, name]) => (
                <button key={k} className="chip" aria-pressed={view === k} onClick={() => setView(k)} disabled={!counts[k]}>
                  {name} <span className="mono ml-1.5 opacity-70">{counts[k]}</span>
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm text-[var(--ink-soft)]">
              Sort
              <select className="field !min-h-9 !w-auto !py-1 text-sm" value={sort} onChange={(e) => setSort(e.target.value as "trust" | "price")}>
                <option value="trust">Best checked</option>
                <option value="price">Lowest price</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((it, i) => (
              <ProductTile key={it.key} item={it} index={i} onOpen={onOpen} />
            ))}
          </div>
          <p className="text-sm text-[var(--ink-soft)]">
            Tap a result for its scorecard and every check. VeriChainX items are paid in USDC with the ownership NFT in the same transaction; store items check out on the store, with no NFT.
          </p>
          <TurnFooter r={r} />
        </section>
      )}
    </>
  );
}

function TurnFooter({ r }: { r: ShopResult }) {
  return (
    <div className="grid gap-2 text-sm text-[var(--ink-soft)]">
      {r.declines.length > 0 && <p>Declined: {r.declines.map((d) => `${d.name} (${d.reason})`).join("; ")}</p>}
      {r.trace.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            What the agent did: {r.trace.length} steps · {r.engine === "scripted" ? "built-in rules" : r.engine}
          </summary>
          <ol className="raised mt-2 grid gap-1 p-4">
            {r.trace.map((s) => (
              <li key={s.step} className="grid grid-cols-[2rem_1fr_auto] gap-2">
                <span className="mono text-right text-[var(--muted)]">{s.step}</span>
                <span className="text-[var(--ink)]">
                  {TOOL_NAMES[s.tool] ?? s.tool}
                  <span className="mono text-[var(--muted)]"> {s.tool}</span>
                </span>
                <span className="mono text-[var(--muted)]">{s.ms} ms</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
