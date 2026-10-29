import { describe, expect, it } from "vitest";

import type { OfferBody } from "@/lib/agent/envelope";
import { listingTextCheck, productScore, recommend, type CheckResult, type Verification } from "@/lib/verify";

const pass: CheckResult = { status: "pass", summary: "ok", evidence: [] };
const fail = (summary: string): CheckResult => ({ status: "fail", summary, evidence: [] });
const neutral: CheckResult = { status: "neutral", summary: "-", evidence: [] };

function v(over: Partial<Verification["checks"]> = {}, scores = { product_score: 90, seller_risk: 20 }) {
  return {
    offer_id: "o",
    verified_seller: true,
    evidence: [],
    ...scores,
    checks: { seller: pass, ownership: pass, origin: pass, photos: pass, listing: pass, risk: { ...pass, score: scores.seller_risk }, ...over },
  };
}

describe("recommendation guardrail (§8.1, §9)", () => {
  it("recommends only when every hard check passes and risk is low", () => {
    expect(recommend(v()).recommendation).toBe("recommended");
  });
  it("excludes an unverified seller", () => {
    expect(recommend(v({ seller: fail("Seller identity not verified") })).recommendation).toBe("excluded");
  });
  it("avoids an offer whose NFT is in someone else's wallet, whatever else passes", () => {
    const r = recommend(v({ ownership: fail("NFT belongs to someone else") }, { product_score: 100, seller_risk: 0 }));
    expect(r).toEqual({ recommendation: "avoid", reasons: ["NFT belongs to someone else"] });
  });
  it("avoids an offer that claims an origin record that fails", () => {
    expect(recommend(v({ origin: fail("Origin record fails") })).recommendation).toBe("avoid");
  });
  it("avoids photos that contradict the origin fingerprint", () => {
    expect(recommend(v({ photos: fail("x") })).recommendation).toBe("avoid");
  });
  it("cautions on high seller risk or weak product score", () => {
    expect(recommend(v({}, { product_score: 90, seller_risk: 65 })).recommendation).toBe("caution");
    expect(recommend(v({}, { product_score: 50, seller_risk: 10 })).recommendation).toBe("caution");
  });
  it("treats no origin record as neutral, not a failure", () => {
    expect(recommend(v({ origin: neutral, photos: neutral }, { product_score: 75, seller_risk: 20 })).recommendation).toBe("recommended");
  });
});

describe("product score", () => {
  it("is zero when ownership fails", () => {
    expect(productScore(pass, null, fail("x"))).toBe(0);
  });
  it("rewards a verified origin record", () => {
    expect(productScore(pass, { score: 80 } as never, pass)).toBe(90);
    expect(productScore(neutral, { score: 80 } as never, pass)).toBe(56);
  });
});

describe("listing text and price (§9)", () => {
  const body = (over: Partial<OfferBody>) => ({ title: "Tote", description: "", pitch: "", price_units: "349000000", ...over }) as OfferBody;
  it("flags replica language", () => {
    const r = listingTextCheck(body({ description: "1:1 mirror quality" }), null);
    expect(r.status).toBe("fail");
    expect(r.evidence[0].text).toMatch(/1:1|mirror quality/);
  });
  it("flags a price far below the origin price", () => {
    const r = listingTextCheck(body({ price_units: "149000000" }), 349_000_000n);
    expect(r.risk).toBe(30);
    expect(r.evidence.find((e) => e.id === "PRICE")?.ok).toBe(false);
  });
  it("passes a normal listing", () => {
    expect(listingTextCheck(body({}), 349_000_000n).status).toBe("pass");
  });
});
