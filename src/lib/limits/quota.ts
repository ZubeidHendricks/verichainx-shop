import { and, eq, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { clientIp, HttpError } from "../http";
import { verifyPlusToken } from "./apple";

// Limits on the features that cost money per use (an AI model call). Nothing is unlimited: every plan,
// paid or not, has a cap. Counted on the server, so calling the API directly doesn't get around them.
//
// Measured on the live site, 18 Dec 2026: one shopping search on Muse Spark is ~16,000 input and
// ~3,500 output tokens, about $0.03. Answering the agent's question runs it again, so a search is
// budgeted at $0.05. Reading chat screenshots is one vision call, budgeted at $0.01.
// Text-only scam checks use no model (fixed rules only) and aren't counted here.

export type Kind = "search" | "scam_photo";
export type Period = "day" | "week" | "month" | "trial";
export type Plan = "plus_week" | "plus_month" | "free" | "web";

type Limit = { n: number; per: Period };

export const LIMITS: Record<Plan, Record<Kind, Limit>> = {
  // HeyBuddy Plus weekly ($2.99): worst case ~$0.42 a week of AI against ~$2.09-2.54 after Apple's cut.
  plus_week: { search: { n: 7, per: "week" }, scam_photo: { n: 7, per: "week" } },
  // Monthly ($7.99) and yearly ($49.99, ~$4.17 a month): worst case ~$1.50 a month.
  plus_month: { search: { n: 25, per: "month" }, scam_photo: { n: 25, per: "month" } },
  // The iOS app without Plus, per device: a few searches to try it, a few screenshot checks a month.
  free: { search: { n: 3, per: "trial" }, scam_photo: { n: 5, per: "month" } },
  // The website, per IP address.
  web: { search: { n: 3, per: "day" }, scam_photo: { n: 3, per: "day" } },
};

// Free app devices on one IP address, together, per day: stops a script minting device ids.
export const FREE_PER_IP_DAY: Record<Kind, number> = { search: 15, scam_photo: 20 };

export type Who = { plan: Plan; subject: string; ip: string };

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Who is asking: a verified HeyBuddy Plus subscription, a HeyBuddy device, or a web visitor.
// The app sends `x-hb-device` (a random id kept in the Keychain) and, with Plus, `x-hb-plus`
// (the App Store's signed transaction).
export async function identify(req: Request): Promise<Who> {
  const ip = clientIp(req);
  const token = req.headers.get("x-hb-plus");
  if (token) {
    const sub = await verifyPlusToken(token).catch(() => null);
    if (sub) return { plan: sub.period === "week" ? "plus_week" : "plus_month", subject: `plus:${sub.originalTransactionId}`, ip };
  }
  const device = req.headers.get("x-hb-device");
  if (device && DEVICE_ID.test(device)) return { plan: "free", subject: `device:${device.toLowerCase()}`, ip };
  return { plan: "web", subject: `ip:${ip}`, ip };
}

export function periodKey(per: Period, now = new Date()): string {
  const iso = now.toISOString();
  if (per === "day") return iso.slice(0, 10);
  if (per === "month") return iso.slice(0, 7);
  if (per === "trial") return "trial";
  // ISO week, e.g. 2026-W51.
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

// When the current period's count starts again, or null for the one-off trial.
export function resetsAt(per: Period, now = new Date()): Date | null {
  const y = now.getUTCFullYear(), m = now.getUTCMonth(), d = now.getUTCDate();
  if (per === "day") return new Date(Date.UTC(y, m, d + 1));
  if (per === "month") return new Date(Date.UTC(y, m + 1, 1));
  if (per === "week") return new Date(Date.UTC(y, m, d + (8 - (now.getUTCDay() || 7))));
  return null;
}

type Counter = { subject: string; kind: Kind; period: string; limit: number };

function countersFor(who: Who, kind: Kind, now: Date): Counter[] {
  const l = LIMITS[who.plan][kind];
  const own: Counter = { subject: who.subject, kind, period: periodKey(l.per, now), limit: l.n };
  if (who.plan !== "free") return [own];
  return [own, { subject: `freeip:${who.ip}`, kind, period: periodKey("day", now), limit: FREE_PER_IP_DAY[kind] }];
}

// Adds one to the counter if it is under its limit; false when the limit is already reached.
async function take(c: Counter): Promise<boolean> {
  const t = schema.usageCounters;
  const rows = await db()
    .insert(t)
    .values({ subject: c.subject, kind: c.kind, period: c.period, count: 1 })
    .onConflictDoUpdate({
      target: [t.subject, t.kind, t.period],
      set: { count: sql`${t.count} + 1`, updatedAt: sql`now()` },
      setWhere: sql`${t.count} < ${c.limit}`,
    })
    .returning({ count: t.count });
  return rows.length > 0;
}

async function giveBack(c: Counter) {
  const t = schema.usageCounters;
  await db()
    .update(t)
    .set({ count: sql`greatest(${t.count} - 1, 0)` })
    .where(and(eq(t.subject, c.subject), eq(t.kind, c.kind), eq(t.period, c.period)));
}

export class LimitReached extends HttpError {
  constructor(public details: { code: "limit_reached"; plan: Plan; kind: Kind; limit: number; per: Period; resets_at: string | null }) {
    super(limitMessage(details.plan, details.kind, details.limit, details.per, details.resets_at), 402);
  }
}

function limitMessage(plan: Plan, kind: Kind, n: number, per: Period, resets: string | null) {
  const what = kind === "search" ? (n === 1 ? "search" : "searches") : n === 1 ? "screenshot check" : "screenshot checks";
  const when = resets ? ` They start again on ${new Date(resets).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}.` : "";
  if (plan === "free" && per === "trial") return `You've used your ${n} free ${what}. Get HeyBuddy Plus for more.`;
  if (plan === "free") return `You've used this month's ${n} free ${what}. Get HeyBuddy Plus for more.${when}`;
  if (plan === "web") return `You've used today's ${n} free ${what} on the website. Get the HeyBuddy app for more.${when}`;
  return `You've used your ${n} ${what} for this ${per}.${when}`;
}

export type Grant = { release: () => Promise<void> };

// Takes one use of `kind`, or throws LimitReached (HTTP 402). Call release() if the use ended up
// costing nothing (no model ran), so it isn't counted.
export async function consume(who: Who, kind: Kind, now = new Date()): Promise<Grant> {
  const counters = countersFor(who, kind, now);
  const taken: Counter[] = [];
  for (const c of counters) {
    if (await take(c)) {
      taken.push(c);
      continue;
    }
    await Promise.all(taken.map(giveBack));
    const own = LIMITS[who.plan][kind];
    // The shared per-IP cap for free devices reports as a daily limit.
    const per = c === counters[0] ? own.per : "day";
    const r = resetsAt(per, now);
    throw new LimitReached({ code: "limit_reached", plan: who.plan, kind, limit: c.limit, per, resets_at: r ? r.toISOString() : null });
  }
  let released = false;
  return {
    release: async () => {
      if (released) return;
      released = true;
      await Promise.all(taken.map(giveBack)).catch((err) => console.warn(`[limits] release failed: ${(err as Error).message}`));
    },
  };
}

// What's left for the asker, for the app's "x searches left" line.
export async function usage(who: Who, now = new Date()) {
  const t = schema.usageCounters;
  const kinds: Kind[] = ["search", "scam_photo"];
  const out: Record<string, { used: number; limit: number; per: Period; resets_at: string | null }> = {};
  for (const kind of kinds) {
    const l = LIMITS[who.plan][kind];
    const period = periodKey(l.per, now);
    const [row] = await db()
      .select({ count: t.count })
      .from(t)
      .where(and(eq(t.subject, who.subject), eq(t.kind, kind), eq(t.period, period)));
    const r = resetsAt(l.per, now);
    out[kind] = { used: row?.count ?? 0, limit: l.n, per: l.per, resets_at: r ? r.toISOString() : null };
  }
  return { plan: who.plan, ...out };
}
