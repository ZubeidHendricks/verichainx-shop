import type { Recommendation } from "@/lib/verify";
import { labelColor } from "./items";

// The hallmark, shrunk to a seal: the ring fills to the overall score in the label's colour, and the
// number is struck in the middle.
export function ScoreSeal({ score, label, size = 52 }: { score: number; label: Recommendation; size?: number }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  const color = labelColor(label);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Score ${score} of 100`}>
      <circle cx={size / 2} cy={size / 2} r={size / 2 - 0.5} fill="var(--sheet)" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--rule)" strokeWidth="3" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={`${(c * score) / 100} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="numeral" fontSize={size * 0.4} fill="var(--ink)">
        {score}
      </text>
    </svg>
  );
}
