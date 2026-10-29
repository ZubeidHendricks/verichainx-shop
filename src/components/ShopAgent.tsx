"use client";

import { useEffect, useRef, useState } from "react";

import type { ShopResult } from "@/lib/agent/buyer";
import { api } from "@/lib/client/wallet-tx";
import { OfferCard } from "./OfferCard";

const EXAMPLES = ["Everyday bag under $400", "Handmade necklace", "Leather backpack for work", "Kente bag under $250"];

const WORKING = [
  "Finding merchant agents",
  "Collecting signed offers",
  "Checking signatures and verified domains",
  "Reading NFT owners on Solana",
  "Matching origin records",
  "Comparing photos with origin marks",
  "Ranking",
];

const TOOL_NAMES: Record<string, string> = {
  discover_merchants: "Found merchant agents",
  request_offers: "Collected signed offers",
  verify_seller: "Checked seller",
  verify_ownership: "Checked NFT owner",
  verify_item: "Checked origin and photos",
  assess_seller_risk: "Scored seller risk",
  present_recommendations: "Ranked offers",
  prepare_purchase: "Prepared purchase",
};

export function ShopAgent() {
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<ShopResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((n) => Math.min(n + 1, WORKING.length - 1)), 2600);
    return () => clearInterval(t);
  }, [busy]);

  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 2 || busy) return;
    setMessage(q);
    setBusy(true);
    setTick(0);
    setError(null);
    try {
      const r = await api<ShopResult>("/api/agent/shop", { json: { message: q, session_id: result?.run_id } });
      setResult(r);
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-8">
      <form
        className="sheet flex flex-col gap-3 p-3 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault();
          ask(message);
        }}
      >
        <label htmlFor="need" className="sr-only">
          What are you looking for?
        </label>
        <input
          id="need"
          className="field !border-0 !bg-transparent text-lg"
          placeholder="What are you looking for, and your budget?"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={500}
          autoComplete="off"
        />
        <button className="btn btn-primary shrink-0" disabled={busy || message.trim().length < 2}>
          {busy ? "Your agent is checking…" : "Ask my agent"}
        </button>
      </form>

      {!result && !busy && (
        <div className="flex flex-wrap gap-2" aria-label="Examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} className="chip" onClick={() => ask(ex)}>
              {ex}
            </button>
          ))}
        </div>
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

      {result && !busy && (
        <section ref={resultsRef} className="grid gap-5 scroll-mt-6" aria-label="Your agent's answer">
          <div className="grid gap-2">
            <p className="eyebrow">Your agent says</p>
            <p className="max-w-3xl text-xl leading-relaxed">{result.answer}</p>
            <p className="mono text-[var(--muted)]">
              {result.engine === "scripted" ? "scripted engine (no model)" : `model: ${result.engine}`} · {result.offers.length} offers ·{" "}
              {result.trace.length} tool calls
            </p>
          </div>

          <div className="grid gap-3">
            {result.offers.map((o, i) => (
              <OfferCard key={o.offer.offer_id} o={o} index={i} />
            ))}
          </div>

          {result.declines.length > 0 && (
            <p className="text-sm text-[var(--ink-soft)]">
              Declined: {result.declines.map((d) => `${d.name} (${d.reason})`).join("; ")}
            </p>
          )}

          <details className="sheet p-4">
            <summary className="cursor-pointer font-semibold">What the agent did ({result.trace.length} steps)</summary>
            <ol className="mt-3 grid gap-1 text-sm">
              {result.trace.map((s) => (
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
        </section>
      )}
    </div>
  );
}
