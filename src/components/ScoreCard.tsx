import type { Scorecard } from "@/lib/verify/scorecard";

const tone = (n: number) => (n >= 70 ? "var(--pass)" : n >= 50 ? "var(--warn)" : "var(--fail)");

// Five bars, one per part of the scorecard, with the notes behind each number one click away.
export function ScoreCard({ card }: { card: Scorecard }) {
  return (
    <div className="mt-3 grid max-w-md gap-1.5" aria-label={`Score ${card.overall} out of 100, ${card.grade}`}>
      <p className="flex items-baseline gap-2">
        <span className="display text-2xl" style={{ color: tone(card.overall) }}>
          {card.overall}
        </span>
        <span className="text-sm font-semibold">{card.grade}</span>
        <span className="mono text-[var(--muted)]">/100</span>
      </p>
      <ul className="grid gap-1">
        {card.rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[5rem_1fr_2rem] items-center gap-2 text-sm" title={r.note}>
            <span className="text-[var(--ink-soft)]">{r.label}</span>
            <span className="h-1.5 overflow-hidden rounded-full bg-[var(--rule)]" aria-hidden>
              {r.score !== null && <span className="block h-full rounded-full" style={{ width: `${r.score}%`, background: tone(r.score) }} />}
            </span>
            <span className="mono text-right">{r.score ?? "–"}</span>
          </li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">How it scored</summary>
        <dl className="mt-1.5 grid gap-1 text-sm">
          {card.rows.map((r) => (
            <div key={r.key} className="grid grid-cols-[5rem_1fr] gap-2">
              <dt className="text-[var(--ink-soft)]">{r.label}</dt>
              <dd>{r.note}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
