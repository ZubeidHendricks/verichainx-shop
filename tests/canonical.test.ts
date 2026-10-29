import { describe, expect, it } from "vitest";

import { canonicalJson, memoText, parseMemo, sha256Hex } from "@/lib/canonical";

describe("canonicalJson", () => {
  it("sorts keys at every level and drops undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[{"y":2,"z":1}]},"b":1}',
    );
  });

  it("gives the same hash regardless of key order", () => {
    expect(sha256Hex(canonicalJson({ x: 1, y: 2 }))).toBe(sha256Hex(canonicalJson({ y: 2, x: 1 })));
  });

  it("writes bigints as strings", () => {
    expect(canonicalJson({ price: 399_000_000n })).toBe('{"price":"399000000"}');
  });
});

describe("memo records", () => {
  const origin = { t: "origin", asset: "A".repeat(44), h: "f".repeat(64), m: "M".repeat(44) };

  it("round-trips an origin record", () => {
    const text = memoText(origin);
    expect(text.startsWith("vcx1:{")).toBe(true);
    expect(parseMemo(text)).toEqual(origin);
  });

  it("rejects records over 500 bytes", () => {
    expect(() => memoText({ t: "origin", pad: "x".repeat(500) })).toThrow(/limit 500/);
  });

  it("ignores memos without the prefix", () => {
    expect(parseMemo('{"t":"origin"}')).toBeNull();
  });
});
