"use client";

import { useEffect, useRef, useState } from "react";

import type { ShopResult } from "@/lib/agent/buyer";
import { api } from "@/lib/client/wallet-tx";
import { OfferCard } from "./OfferCard";
import { StoreCard } from "./StoreCard";

const EXAMPLES = ["A black tracksuit", "Everyday bag under $400", "Running shoes", "Handmade necklace"];

const WORKING = [
  "Reading what you asked for",
  "Asking VeriChainX makers' agents",
  "Searching real Shopify stores",
  "Checking signatures and NFT owners on Solana",
  "Checking each store's domain, reviews and refund policy",
  "Looking for dropship signs",
  "Scoring authenticity, quality, value and delivery",
  "Comparing photos with origin marks",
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
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const last = [...thread].reverse().find((e): e is Extract<Entry, { role: "agent" }> => e.role === "agent")?.result;
  const asking = Boolean(last?.question) && !busy;

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((n) => Math.min(n + 1, WORKING.length - 1)), 2600);
    return () => clearInterval(t);
  }, [busy]);

  useEffect(() => {
    if (thread.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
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

  return (
    <div className="grid gap-6">
      {thread.length > 0 && (
        <ol className="grid gap-5" aria-label="Conversation with your agent" aria-live="polite">
          {thread.map((e, i) =>
            e.role === "shopper" ? (
              <li key={i} className="reveal flex justify-end">
                <p className="max-w-[36rem] rounded-[var(--radius)] rounded-br-sm bg-[var(--ink)] px-4 py-2.5 text-[var(--vellum)]">{e.text}</p>
              </li>
            ) : (
              <li key={i} className="grid gap-4">
                <AgentTurn r={e.result} onPick={send} live={e.result === last && asking} />
              </li>
            ),
          )}
        </ol>
      )}

      {busy && (
        <ol className="grid gap-1.5" aria-live="polite">
          {WORKING.slice(0, tick + 1).map((w, i) => (
            <li key={w} className="reveal flex items-center gap-3 text-[var(--ink-soft)]">
              <span className="mono w-6 text-right">{i + 1}</span>
              <span className={i === tick ? "text-[var(--ink)]" : undefined}>
                {w}
                {i === tick ? "…" : ""}
              </span>
            </li>
          ))}
        </ol>
      )}

      {error && (
        <p role="alert" className="sheet p-4 text-[var(--fail)]">
          {error}
        </p>
      )}

      <form
        className="sheet flex flex-col gap-3 p-3 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault();
          send(message);
        }}
      >
        <label htmlFor="need" className="sr-only">
          {asking ? "Answer your agent" : "What are you looking for?"}
        </label>
        <input
          id="need"
          ref={inputRef}
          className="field !border-0 !bg-transparent text-lg"
          placeholder={asking ? "Type your answer, or tap one above" : thread.length ? "Ask for something else, or say which one to buy" : "What are you looking for?"}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={500}
          autoComplete="off"
        />
        <button className="btn btn-primary shrink-0" disabled={busy || message.trim().length < 2}>
          {busy ? "Your agent is working…" : asking ? "Answer" : "Ask my agent"}
        </button>
      </form>

      {!thread.length && !busy && (
        <div className="flex flex-wrap gap-2" aria-label="Examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} className="chip" onClick={() => send(ex)}>
              {ex}
            </button>
          ))}
        </div>
      )}
      {thread.length > 0 && !busy && (
        <button className="link justify-self-start text-sm" onClick={reset}>
          Start a new search
        </button>
      )}
      <div ref={endRef} />
    </div>
  );
}

function AgentTurn({ r, onPick, live }: { r: ShopResult; onPick: (text: string) => void; live: boolean }) {
  const hasResults = r.offers.length > 0 || r.stores.length > 0;
  return (
    <>
      <div className="reveal grid max-w-3xl gap-2">
        <p className="eyebrow">Your agent</p>
        <p className="whitespace-pre-line text-xl leading-relaxed">{r.answer}</p>
        {r.question && live && (
          <div className="mt-1 flex flex-wrap gap-2" aria-label="Quick answers">
            {r.question.options.map((o) => (
              <button key={o} className="chip" onClick={() => onPick(o)}>
                {o}
              </button>
            ))}
          </div>
        )}
        {hasResults && (
          <p className="mono text-[var(--muted)]">
            {r.engine === "scripted" ? "built-in rules (no model)" : `model: ${r.engine}`} · {r.offers.length} maker offers · {r.stores.length} store results · {r.trace.length} steps
          </p>
        )}
      </div>

      {r.offers.length > 0 && (
        <section className="grid gap-3" aria-label="From VeriChainX makers">
          <div>
            <h2 className="display text-2xl">From VeriChainX makers</h2>
            <p className="text-sm text-[var(--ink-soft)]">Ownership NFT checked on Solana. Pay in USDC; the NFT comes to you in the same transaction.</p>
          </div>
          {r.offers.map((o, i) => (
            <OfferCard key={o.offer.offer_id} o={o} index={i} />
          ))}
        </section>
      )}

      {r.stores.length > 0 && (
        <section className="grid gap-3" aria-label="From real stores">
          <div>
            <h2 className="display text-2xl">From real stores</h2>
            <p className="text-sm text-[var(--ink-soft)]">
              Found in Shopify&apos;s catalog{r.brief.ships_to ? `, shipping to ${r.brief.ships_to}` : ""}. Checked on domain, reviews, refund policy and dropship signs, and scored. You buy on the store&apos;s own checkout; there&apos;s no ownership NFT.
            </p>
          </div>
          {r.stores.map((s, i) => (
            <StoreCard key={s.id} s={s} index={i} />
          ))}
        </section>
      )}

      {r.declines.length > 0 && hasResults && (
        <p className="text-sm text-[var(--ink-soft)]">Declined: {r.declines.map((d) => `${d.name} (${d.reason})`).join("; ")}</p>
      )}

      {r.trace.length > 0 && hasResults && (
        <details className="sheet p-4">
          <summary className="cursor-pointer font-semibold">What the agent did ({r.trace.length} steps)</summary>
          <ol className="mt-3 grid gap-1 text-sm">
            {r.trace.map((s) => (
              <li key={s.step} className="grid grid-cols-[2rem_1fr_auto] gap-2">
                <span className="mono text-right text-[var(--muted)]">{s.step}</span>
                <span>
                  {TOOL_NAMES[s.tool] ?? s.tool}
                  <span className="mono text-[var(--muted)]"> {s.tool}</span>
                </span>
                <span className="mono text-[var(--muted)]">{s.ms} ms</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}
