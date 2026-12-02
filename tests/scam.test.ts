import { describe, expect, it } from "vitest";

import { checkChat } from "@/lib/scam/check";
import { labelFor, modelSignals, profileSignals, textSignals } from "@/lib/scam/rules";

const ids = (t: string) => textSignals(t).map((s) => s.id).sort();

describe("chat scam rules", () => {
  it("finds the classic deposit, Zelle and code scam", () => {
    const t = "Them: lots of people are asking, first to pay gets it\nThem: send a $50 deposit by Zelle to hold it for you\nThem: can you send me the code I just sent";
    expect(ids(t)).toEqual(["app_payment", "pay_before_seeing", "pressure", "verification_code"]);
    expect(labelFor(textSignals(t))).toBe("avoid");
  });

  it("finds fake payment notices and overpayment", () => {
    expect(ids("I paid but the payment is pending until you upgrade to a business account")).toContain("fake_payment_notice");
    expect(ids("I overpaid by mistake, please send back the difference")).toContain("overpayment");
    expect(ids("I'll pay with a cashier's check")).toContain("overpayment");
  });

  it("ignores negated mentions", () => {
    expect(ids("I don't take Zelle, cash only when we meet")).toEqual([]);
    expect(ids("No deposit needed, just come by")).toEqual([]);
    expect(ids("I never ask you to pay first")).toEqual([]);
    // A negation further back, or before a comma, doesn't cancel the sign.
    expect(ids("I don't do PayPal, only Zelle")).toEqual(["app_payment"]);
    expect(ids("Don't worry about it, send a deposit")).toEqual(["pay_before_seeing"]);
  });

  it("quotes the line that matched", () => {
    const [s] = textSignals("Hello\nPay with an Apple gift card please\nThanks");
    expect(s.id).toBe("risky_payment");
    expect(s.evidence).toBe("Pay with an Apple gift card please");
  });

  it("treats Facebook links as fine and others as outside links", () => {
    expect(ids("see https://www.facebook.com/marketplace/item/123")).toEqual([]);
    expect(ids("track it at https://fedex-delivery-pay.com/x")).toEqual(["outside_link"]);
  });

  it("labels by severity, not count of words", () => {
    expect(labelFor([])).toBe("no_flags");
    expect(labelFor(textSignals("urgent"))).toBe("no_flags");
    // One sign per kind: several pressure phrases are still one minor sign.
    expect(labelFor(textSignals("urgent, today only, lots of people are interested"))).toBe("no_flags");
    expect(labelFor([...textSignals("today only"), ...profileSignals({ ratings: 0 })])).toBe("caution");
    expect(labelFor(textSignals("text me at 555-123-4567"))).toBe("caution");
  });

  it("flags new profiles and no ratings from profile facts", () => {
    const now = new Date("2026-12-02");
    expect(profileSignals({ joinedYear: 2026, ratings: 0 }, now).map((s) => s.id)).toEqual(["new_profile", "no_ratings"]);
    expect(profileSignals({ joinedYear: 2015, ratings: 12 }, now)).toEqual([]);
  });

  it("keeps model signs only with a real quote from the transcript", () => {
    const t = "Them: my brother has the keys, he'll leave it on the porch once you pay";
    const out = modelSignals(
      [
        { id: "pay_before_seeing", quote: "he'll leave it on the porch once you pay" },
        { id: "risky_payment", quote: "pay in bitcoin" }, // not in the chat
        { id: "made_up", quote: "my brother" },
        { id: "new_profile", quote: "my brother" }, // profile facts only
      ],
      t,
      new Set(),
    );
    expect(out.map((s) => s.id)).toEqual(["pay_before_seeing"]);
    expect(out[0].source).toBe("model");
  });
});

describe("checkChat", () => {
  it("checks only the other person's lines", async () => {
    const r = await checkChat({ text: "Me: can I pay with Zelle?\nThem: cash when we meet is fine" });
    expect(r.signals).toEqual([]);
    expect(r.label).toBe("no_flags");
  });

  it("works on pasted text with no model", async () => {
    const r = await checkChat({ text: "Them: I'm deployed so my courier will deliver, pay with a Steam gift card" });
    expect(r.label).toBe("avoid");
    expect(r.signals[0].severity).toBe("high");
    expect(r.engine).toBe("rules");
  });
});
