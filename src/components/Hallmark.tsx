// The hallmark: an assay-style seal whose engraved ring lists the checks an offer passed. The centre
// mark is the verdict. Rendered as SVG so it scales from a card corner to a page header.
type Mark = "recommended" | "caution" | "avoid" | "excluded";

const CENTRE: Record<Mark, { glyph: string; word: string; color: string }> = {
  recommended: { glyph: "✓", word: "VERIFIED", color: "var(--pass)" },
  caution: { glyph: "!", word: "CAUTION", color: "var(--warn)" },
  avoid: { glyph: "✕", word: "AVOID", color: "var(--fail)" },
  excluded: { glyph: "✕", word: "UNVERIFIED", color: "var(--fail)" },
};

export function Hallmark({
  mark,
  ring,
  size = 112,
  animate = false,
  id,
}: {
  mark: Mark;
  ring: string[];
  size?: number;
  animate?: boolean;
  id: string;
}) {
  const c = CENTRE[mark];
  const text = `${ring.join(" · ")} · `.toUpperCase();
  const pathId = `hm-${id}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      aria-label={`${c.word}: ${ring.join(", ")}`}
      className={animate ? "stamp-in" : undefined}
      style={animate ? undefined : { transform: "rotate(-6deg)" }}
    >
      <defs>
        <path id={pathId} d="M60,60 m-45,0 a45,45 0 1,1 90,0 a45,45 0 1,1 -90,0" />
      </defs>
      <circle cx="60" cy="60" r="57" fill="none" stroke={c.color} strokeWidth="2.5" />
      <circle cx="60" cy="60" r="35" fill="none" stroke={c.color} strokeWidth="1.25" strokeDasharray="2 2.5" />
      <text fill={c.color} fontSize="8.6" fontWeight="700" letterSpacing="1.1" style={{ fontFamily: "var(--font-display)" }}>
        <textPath href={`#${pathId}`} textLength="282" lengthAdjust="spacingAndGlyphs">
          {text}
        </textPath>
      </text>
      <text x="60" y="64" textAnchor="middle" fill={c.color} fontSize="30" fontWeight="800" style={{ fontFamily: "var(--font-display)" }}>
        {c.glyph}
      </text>
      <text x="60" y="80" textAnchor="middle" fill={c.color} fontSize="9" fontWeight="700" letterSpacing="1.4" style={{ fontFamily: "var(--font-display)" }}>
        {c.word}
      </text>
    </svg>
  );
}

// Short ring words from a verification's checks.
export function ringFor(v: { checks: Record<string, { status: string }> } | null): string[] {
  if (!v) return ["not verified"];
  const s = v.checks;
  const w = (st: string, ok: string, bad: string, neutral = bad) => (st === "pass" ? ok : st === "fail" ? bad : neutral);
  return [
    w(s.seller.status, "seller verified", "seller unverified"),
    w(s.ownership.status, "nft held", "nft elsewhere"),
    w(s.origin.status, "origin anchored", "origin fails", "no origin"),
    w(s.photos.status, "marks match", "marks differ", "photos unchecked"),
  ];
}
