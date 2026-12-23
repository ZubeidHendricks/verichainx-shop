import { describe, expect, it } from "vitest";

import { verifyPlusToken } from "@/lib/limits/apple";
import { identify, LIMITS, LimitReached, periodKey, resetsAt } from "@/lib/limits/quota";

describe("usage limits", () => {
  it("names periods by UTC day, ISO week and month", () => {
    const thu = new Date("2026-12-17T23:30:00Z");
    expect(periodKey("day", thu)).toBe("2026-12-17");
    expect(periodKey("month", thu)).toBe("2026-12");
    expect(periodKey("week", thu)).toBe("2026-W51");
    expect(periodKey("trial", thu)).toBe("trial");
    // 1 Jan 2027 is a Friday: still in ISO week 53 of 2026.
    expect(periodKey("week", new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
  });

  it("resets at the next day, Monday or first of the month", () => {
    const thu = new Date("2026-12-17T10:00:00Z");
    expect(resetsAt("day", thu)?.toISOString()).toBe("2026-12-18T00:00:00.000Z");
    expect(resetsAt("week", thu)?.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(resetsAt("week", new Date("2026-12-20T10:00:00Z"))?.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(resetsAt("month", thu)?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(resetsAt("trial", thu)).toBeNull();
  });

  it("has a cap on every plan", () => {
    for (const plan of Object.values(LIMITS)) for (const l of Object.values(plan)) expect(l.n).toBeGreaterThan(0);
  });

  it("treats a request with no app headers as the website, by IP", async () => {
    const who = await identify(new Request("http://x/", { headers: { "x-forwarded-for": "203.0.113.9" } }));
    expect(who).toEqual({ plan: "web", subject: "ip:203.0.113.9", ip: "203.0.113.9" });
  });

  it("counts a HeyBuddy device on its own, and ignores a bad device id or a fake Plus token", async () => {
    const id = "6F9619FF-8B86-D011-B42D-00C04FC964FF";
    const who = await identify(new Request("http://x/", { headers: { "x-hb-device": id, "x-hb-plus": "not.a.jws" } }));
    expect(who.plan).toBe("free");
    expect(who.subject).toBe(`device:${id.toLowerCase()}`);
    const bad = await identify(new Request("http://x/", { headers: { "x-hb-device": "'; drop table" } }));
    expect(bad.plan).toBe("web");
  });

  it("rejects a token that isn't signed by Apple", async () => {
    const fake = [{ alg: "ES256", x5c: ["AAAA"] }, { productId: "com.verichainx.app.plus.monthly", expiresDate: Date.now() + 1e9 }, {}]
      .map((p) => Buffer.from(JSON.stringify(p)).toString("base64url"))
      .join(".");
    expect(await verifyPlusToken(fake)).toBeNull();
  });

  it("explains a reached limit with a 402 and when it resets", () => {
    const e = new LimitReached({ code: "limit_reached", plan: "plus_month", kind: "search", limit: 25, per: "month", resets_at: "2027-01-01T00:00:00.000Z" });
    expect(e.status).toBe(402);
    expect(e.message).toBe("You've used your 25 searches for this month. They start again on January 1.");
    const free = new LimitReached({ code: "limit_reached", plan: "free", kind: "search", limit: 3, per: "trial", resets_at: null });
    expect(free.message).toContain("Get HeyBuddy Plus");
  });
});
