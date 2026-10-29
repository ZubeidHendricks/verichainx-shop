import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { validShop, verifyOAuthHmac, verifyWebhookHmac } from "@/lib/market/shopify";
import { openSession, sealSession } from "@/lib/session";

const secret = "hush";

describe("Shopify HMAC checks (§15)", () => {
  it("verifies OAuth query HMAC (hex over sorted params)", () => {
    const params = new URLSearchParams({ shop: "a.myshopify.com", code: "c0de", state: "s", timestamp: "1700000000" });
    const message = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
    params.set("hmac", createHmac("sha256", secret).update(message).digest("hex"));
    expect(verifyOAuthHmac(params, secret)).toBe(true);
    params.set("code", "other");
    expect(verifyOAuthHmac(params, secret)).toBe(false);
  });

  it("verifies webhook HMAC (base64 over raw body)", () => {
    const raw = JSON.stringify({ id: 1, line_items: [] });
    const header = createHmac("sha256", secret).update(raw).digest("base64");
    expect(verifyWebhookHmac(raw, header, secret)).toBe(true);
    expect(verifyWebhookHmac(raw + " ", header, secret)).toBe(false);
    expect(verifyWebhookHmac(raw, null, secret)).toBe(false);
  });

  it("only accepts myshopify.com shop names", () => {
    expect(validShop("store-1.myshopify.com")).toBe(true);
    expect(validShop("evil.com")).toBe(false);
    expect(validShop("x.myshopify.com.evil.com")).toBe(false);
  });
});

describe("merchant session cookie", () => {
  it("round-trips and rejects tampering or expiry", () => {
    const v = sealSession("m-1");
    expect(openSession(v)).toBe("m-1");
    expect(openSession(v.replace(/^./, "x"))).toBeNull();
    expect(openSession(v, Date.now() + 8 * 24 * 3600 * 1000)).toBeNull();
    expect(openSession(undefined)).toBeNull();
  });
});
