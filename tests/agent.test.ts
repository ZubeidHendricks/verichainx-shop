import { describe, expect, it } from "vitest";

import { budgetFrom, relevance, tokens } from "@/lib/agent/merchant";
import { extractJson } from "@/lib/ai/reason";

describe("need parsing", () => {
  it("reads budgets in the ways people write them", () => {
    expect(budgetFrom("everyday bag under $400")).toBe(400);
    expect(budgetFrom("necklace below 120 usdc")).toBe(120);
    expect(budgetFrom("max $1,250 for a backpack")).toBe(1250);
    expect(budgetFrom("a $90 wallet")).toBe(90);
    expect(budgetFrom("handmade necklace")).toBeUndefined();
  });

  it("matches singular and plural and ignores filler", () => {
    expect(tokens("I need some leather bags")).toEqual(["leather", "bag"]);
    const tote = { title: "Noor everyday tote", description: "leather bag", category: "bags" };
    expect(relevance("everyday bag under $400", tote)).toBe(1);
    expect(relevance("glass necklace", tote)).toBe(0);
  });
});

describe("model output parsing", () => {
  it("finds JSON in fenced, prefixed or reasoning-wrapped replies", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a":[1,2]} thanks')).toEqual({ a: [1, 2] });
    expect(extractJson('<think>{"no":1}</think>{"yes":2}')).toEqual({ yes: 2 });
    expect(extractJson("no json")).toBeNull();
  });
});
