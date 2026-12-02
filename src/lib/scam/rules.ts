// Marketplace chat scam checks. Fixed rules decide the label; a model may only read screenshots into
// text and point at catalogue signs with a quote, never set the label itself. We label the
// conversation, not the person: the result lists warning signs, never "this seller is a scammer".

export type Severity = "high" | "medium" | "low";
export type ChatLabel = "avoid" | "caution" | "no_flags";

export type SignalId =
  | "risky_payment"
  | "app_payment"
  | "verification_code"
  | "pay_before_seeing"
  | "fake_payment_notice"
  | "overpayment"
  | "personal_details"
  | "off_platform_contact"
  | "no_meetup"
  | "outside_link"
  | "pressure"
  | "new_profile"
  | "no_ratings"
  | "price_too_low";

type Catalogue = { severity: Severity; title: string; why: string; advice: string; patterns: RegExp[] };

// Each pattern is matched case-insensitively against the transcript.
export const SIGNALS: Record<SignalId, Catalogue> = {
  risky_payment: {
    severity: "high",
    title: "Asks for a payment you can't get back",
    why: "Gift cards, wire transfers, Western Union and crypto can't be reversed, which is why scammers ask for them.",
    advice: "Pay only in person, when you have the item, or through Facebook checkout where it's offered.",
    patterns: [/\bgift ?cards?\b/, /\b(apple|google play|steam|amazon|itunes|vanilla) (card|gift)/, /\bwire (transfer|the money)\b/, /\bwestern union\b/, /\bmoney ?gram\b/, /\b(bitcoin|btc|crypto|usdt|tether|ethereum)\b/],
  },
  app_payment: {
    severity: "medium",
    title: "Wants payment by Zelle, Cash App, Venmo or PayPal Friends and Family",
    why: "These work like cash: once sent, there's no buyer protection if the item never comes.",
    advice: "Only use these in person, after you've seen and checked the item.",
    patterns: [/\bzelle\b/, /\bcash ?app\b/, /\bvenmo\b/, /\bfriends (and|&) family\b/, /\bf ?& ?f\b/, /\bchime\b/],
  },
  verification_code: {
    severity: "high",
    title: "Asks for a code sent to your phone",
    why: "A code texted to you is how someone sets up a Google Voice number or takes over an account in your name. No real buyer or seller needs it.",
    advice: "Never share a code that was sent to your phone or email, with anyone.",
    patterns: [/\bverification code\b/, /\b(6|six)[- ]digit\b/, /\bsend (me )?(the|that|your) code\b/, /\bcode (i|we) (just )?sent\b/, /\bgoogle voice\b/, /\bconfirm (you'?re|you are) (real|not a (bot|scammer))\b/],
  },
  pay_before_seeing: {
    severity: "high",
    title: "Wants money before you see the item",
    why: "A deposit \"to hold it\" or payment up front is the most common Marketplace scam: the item doesn't exist.",
    advice: "Don't pay anything until you're with the item. A real seller can wait.",
    patterns: [/\bdeposits?\b/, /\bhold it for you\b/, /\b(pay|send( the)?( money| payment)?) (first|upfront|up front|in advance|before)\b/, /\bpayment (first|upfront|up front|in advance)\b/, /\bsend (half|50%)\b/],
  },
  fake_payment_notice: {
    severity: "high",
    title: "Talks about a \"pending\" payment or an account upgrade",
    why: "Emails saying a payment is pending until you upgrade your account or send money first are fakes. Real payment apps don't hold money like that.",
    advice: "Check your payment app directly, not through a link or email from them. Don't send anything to \"release\" a payment.",
    patterns: [/\bpayment (is )?pending\b/, /\bcheck your (e-?mail|inbox|spam)\b/, /\bupgrade (your|to a) (business )?account\b/, /\bbusiness account\b/, /\brelease the (funds|payment|money)\b/, /\b(funds|payment) (on hold|held)\b/],
  },
  overpayment: {
    severity: "high",
    title: "Overpays, or offers a check",
    why: "Sending too much and asking for the difference back, or paying by cashier's or certified check, is a classic scam: the original payment bounces later.",
    advice: "Refuse overpayments and checks. Never send money back to someone who overpaid.",
    patterns: [/\boverpa(id|y)\b/, /\b(send|refund|return) (me )?(back )?the (difference|extra|rest)\b/, /\b(cashier'?s|certified) che(ck|que)\b/, /\bmoney order\b/],
  },
  personal_details: {
    severity: "high",
    title: "Asks for bank, card or ID details",
    why: "Nobody needs your bank login, card number or ID to buy or sell an item.",
    advice: "Don't share bank logins, card numbers, ID photos or social security numbers.",
    patterns: [/\b(bank|online banking) (login|username|password|details)\b/, /\bcard (number|details)\b/, /\bcvv\b/, /\b(ssn|social security)\b/, /\b(photo|picture|copy) of (your )?(id|license|licence|passport)\b/],
  },
  off_platform_contact: {
    severity: "medium",
    title: "Wants to move the chat off Facebook",
    why: "Moving to WhatsApp, text or email gets you away from Facebook's reporting and leaves no record on the listing.",
    advice: "Keep the conversation in Messenger until the sale is done.",
    patterns: [/\bwhats ?app\b/, /\btelegram\b/, /\b(text|call|email|e-mail) me (at|on)\b/, /\bmy (number|email|e-mail) is\b/, /\b\+?\d{1,3}[ -]?\(?\d{3}\)?[ -]?\d{3}[ -]?\d{4}\b/, /\b[\w.+-]+@[\w-]+\.[\w.]+\b/],
  },
  no_meetup: {
    severity: "medium",
    title: "Won't meet in person",
    why: "Being away, deployed or \"only shipping\" means you can't see the item before paying.",
    advice: "For local listings, insist on meeting in a public place. Walk away if they won't.",
    patterns: [/\b(can'?t|cannot|unable to|won'?t be able to) meet\b/, /\bout of (town|state|the country)\b/, /\b(deployed|on deployment|offshore|on a rig)\b/, /\b(ship|shipping) only\b/, /\b(courier|mover|agent|my (cousin|brother|son|daughter|driver)) (will|to|can) (pick|collect|deliver)/, /\bi'?ll (ship|send) it (to you )?(once|after|when) (you|i)/],
  },
  outside_link: {
    severity: "medium",
    title: "Sends a link to another website",
    why: "Links to \"delivery\", \"payment\" or \"verification\" sites are often fake pages that steal card or login details.",
    advice: "Don't enter card or login details on a site someone sent you in a chat.",
    patterns: [/\bhttps?:\/\/(?!(www\.|m\.|web\.)?(facebook|fb|messenger)\.com)\S+/, /\b(bit\.ly|tinyurl\.com|t\.co|cutt\.ly|rb\.gy|is\.gd)\/\S+/],
  },
  pressure: {
    severity: "low",
    title: "Rushes you",
    why: "Pressure (\"lots of people want it\", \"today only\") is used to stop you thinking it over.",
    advice: "Take your time. If it's gone, it's gone.",
    patterns: [/\b(lots of|many|several|other) (people|buyers) (are )?(interested|asking|want)/, /\bfirst (one )?to pay\b/, /\b(today|tonight) only\b/, /\b(act|decide) (fast|quickly|now)\b/, /\burgent(ly)?\b/, /\bright now or\b/],
  },
  new_profile: {
    severity: "medium",
    title: "Profile is new",
    why: "Scam profiles are usually made recently and thrown away after a few sales.",
    advice: "Look at the profile: friends, posts and other listings. A brand-new, empty profile is a reason to be careful.",
    patterns: [],
  },
  no_ratings: {
    severity: "low",
    title: "No Marketplace ratings",
    why: "Everyone starts with none, but it means there's no history to go on.",
    advice: "Meet in person and check the item before paying.",
    patterns: [],
  },
  price_too_low: {
    severity: "medium",
    title: "Price looks far below normal",
    why: "A price much lower than the item usually sells for is the bait in most Marketplace scams.",
    advice: "Compare with other listings for the same item. If it's far cheaper, ask why before going further.",
    patterns: [],
  },
};

export type Signal = {
  id: SignalId;
  severity: Severity;
  title: string;
  why: string;
  advice: string;
  // What was found: a quote from the chat or the fact it comes from.
  evidence: string;
  source: "rules" | "model";
};

export type ProfileFacts = {
  joinedYear?: number | null;
  ratings?: number | null;
};

const NEGATION = /\b(no|not|don'?t|do not|never|won'?t|will not|can'?t|cannot|isn'?t)\b[^.,;!?\n]{0,14}$/i;

function quoteAround(text: string, index: number, length: number) {
  const start = Math.max(0, text.lastIndexOf("\n", index) + 1, index - 80);
  let end = text.indexOf("\n", index + length);
  if (end < 0) end = text.length;
  end = Math.min(end, index + length + 80);
  const q = text.slice(start, end).trim();
  return `${start > 0 && text[start - 1] !== "\n" ? "…" : ""}${q}${end < text.length && text[end] !== "\n" ? "…" : ""}`;
}

const make = (id: SignalId, evidence: string, source: Signal["source"]): Signal => {
  const { severity, title, why, advice } = SIGNALS[id];
  return { id, severity, title, why, advice, evidence, source };
};

// Text signs, one per catalogue entry, with the first quote that matched. A match just after "no",
// "don't" or "never" ("I don't take Zelle") doesn't count.
export function textSignals(transcript: string): Signal[] {
  const out: Signal[] = [];
  for (const [id, sig] of Object.entries(SIGNALS) as [SignalId, Catalogue][]) {
    for (const re of sig.patterns) {
      const g = new RegExp(re.source, "gi");
      let m: RegExpExecArray | null;
      let found: string | null = null;
      while ((m = g.exec(transcript))) {
        if (!NEGATION.test(transcript.slice(Math.max(0, m.index - 40), m.index))) {
          found = quoteAround(transcript, m.index, m[0].length);
          break;
        }
        if (m[0].length === 0) g.lastIndex++;
      }
      if (found) {
        out.push(make(id, found, "rules"));
        break;
      }
    }
  }
  return out;
}

export function profileSignals(p: ProfileFacts, now = new Date()): Signal[] {
  const out: Signal[] = [];
  const year = now.getUTCFullYear();
  if (p.joinedYear && p.joinedYear >= year - 1 && p.joinedYear <= year) {
    out.push(make("new_profile", `Joined Facebook in ${p.joinedYear}`, "rules"));
  }
  if (p.ratings === 0) out.push(make("no_ratings", "0 ratings on the profile", "rules"));
  return out;
}

// Model observations are kept only for catalogue signs we didn't already find, and only when the
// quote really appears in the transcript (or, for price, when the model gives a reason).
export function modelSignals(found: { id: string; quote: string }[], transcript: string, have: Set<SignalId>): Signal[] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const t = norm(transcript);
  const out: Signal[] = [];
  for (const f of found) {
    if (!(f.id in SIGNALS) || have.has(f.id as SignalId)) continue;
    const id = f.id as SignalId;
    const q = norm(f.quote);
    if (q.length < 3) continue;
    if (id !== "price_too_low" && !t.includes(q)) continue;
    if (id === "new_profile" || id === "no_ratings") continue; // decided from profile facts only
    have.add(id);
    out.push(make(id, f.quote.trim(), "model"));
  }
  return out;
}

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

// The label, from the signs alone. Any high sign, or three medium ones, is avoid. Any medium or two
// low ones is caution. No signs is "no_flags", which is not a promise the person is genuine.
export function labelFor(signals: Signal[]): ChatLabel {
  const n = (s: Severity) => signals.filter((x) => x.severity === s).length;
  if (n("high") > 0 || n("medium") >= 3) return "avoid";
  if (n("medium") > 0 || n("low") >= 2) return "caution";
  return "no_flags";
}

export const sortSignals = (s: Signal[]) => [...s].sort((a, b) => RANK[a.severity] - RANK[b.severity]);

export const SAFE_HABITS = [
  "Meet in a busy public place in daylight. Many police stations have a safe exchange spot.",
  "Check the item works before any money changes hands.",
  "Pay on the spot, in person. Never send a deposit.",
  "Never share a code sent to your phone or email.",
  "Keep the chat in Messenger so there's a record.",
];

export function summaryFor(label: ChatLabel, signals: Signal[]): string {
  if (label === "no_flags") {
    return "We didn't find common scam signs in what you shared. That isn't proof the other person is genuine, so stick to the safe habits below.";
  }
  const high = signals.filter((s) => s.severity === "high").length;
  const word = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  if (label === "avoid") {
    return high
      ? `This conversation shows ${word(high, "serious scam sign")}${signals.length > high ? ` and ${word(signals.length - high, "other warning sign")}` : ""}. We'd stop here and not send money or codes.`
      : `This conversation shows ${word(signals.length, "warning sign")} together, which is a common scam pattern. We'd stop here.`;
  }
  return `This conversation shows ${word(signals.length, "warning sign")}. It may be genuine, but only go ahead in person, with the item in front of you.`;
}
