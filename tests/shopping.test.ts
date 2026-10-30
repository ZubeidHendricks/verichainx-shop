import { describe, expect, it } from "vitest";

import { briefFrom, nextQuestion } from "@/lib/agent/buyer";
import { searchCatalog, toStoreProduct, type StoreProduct } from "@/lib/market/shopify-catalog";
import { brandIn, checkStore, registrableDomain } from "@/lib/verify/store";

// Shaped like a product from Shopify's Global Catalog (search_catalog).
const catalogProduct = (over: Record<string, unknown> = {}) => ({
  id: "gid://shopify/p/abc",
  title: "Agility 2.0 Tracksuit - Black",
  description: { plain: "Lightweight <b>tracksuit</b>." },
  url: "https://montirex.com/products/agility",
  media: [{ type: "image", url: "https://cdn.shopify.com/a.jpg" }],
  rating: { value: 4.9, count: 338 },
  variants: [
    { id: "gid://shopify/ProductVariant/1", title: "S", price: { amount: 150000, currency: "ZAR" }, checkout_url: "https://montirex.com/cart/1:1", seller: { name: "Montirex", domain: "montirex.myshopify.com", links: [{ type: "refund_policy", url: "https://montirex.com/policies/refund-policy" }] } },
    { id: "gid://shopify/ProductVariant/2", title: "M", price: { amount: 150000, currency: "ZAR" }, list_price: { amount: 180000, currency: "ZAR" }, checkout_url: "https://montirex.com/cart/2:1", seller: { name: "Montirex", domain: "montirex.myshopify.com", links: [{ type: "refund_policy", url: "https://montirex.com/policies/refund-policy" }] } },
  ],
  ...over,
});

const product = (over: Partial<StoreProduct> = {}, store: Partial<StoreProduct["store"]> = {}): StoreProduct => {
  const p = toStoreProduct(catalogProduct())!;
  return { ...p, ...over, store: { ...p.store, ...store } };
};

const noPartner = async () => null;

describe("what the agent asks before searching", () => {
  it("asks for budget and size for clothing, and takes the country from the hint", () => {
    const brief = briefFrom([{ role: "shopper", text: "black tracksuit" }], { country: "ZA" });
    expect(brief).toEqual({ item: "black tracksuit", ships_to: "ZA" });
    expect(nextQuestion(brief, 0)?.text).toBe("Happy to find that. What's your budget, and what size?");
  });

  it("reads budget, size and country from later answers, then stops asking", () => {
    const brief = briefFrom([
      { role: "shopper", text: "black tracksuit" },
      { role: "agent", text: "What's your budget, and what size?" },
      { role: "shopper", text: "under $100, size M, ship to Cape Town" },
    ]);
    expect(brief).toEqual({ item: "black tracksuit", budget_usd: 100, size: "M", ships_to: "ZA" });
    expect(nextQuestion(brief, 1)).toBeNull();
  });

  it("doesn't ask about size for things that have none, and never asks a third time", () => {
    expect(nextQuestion({ item: "handmade necklace", budget_usd: 80, ships_to: "US" }, 0)).toBeNull();
    expect(nextQuestion({ item: "running shoes" }, 2)).toBeNull();
  });

  it("doesn't mistake 'us' for the United States or a UK shoe size for Britain", () => {
    expect(briefFrom([{ role: "shopper", text: "help us find boots UK 9 under $200" }]).ships_to).toBeUndefined();
    expect(briefFrom([{ role: "shopper", text: "boots, ship to the US" }]).ships_to).toBe("US");
    expect(briefFrom([{ role: "shopper", text: "boots UK 9" }]).size).toBe("9");
  });
});

describe("Shopify catalog results", () => {
  it("maps a product to the shopper's size, the store's own domain and its refund policy", () => {
    const p = toStoreProduct(catalogProduct(), "m")!;
    expect(p.variant_title).toBe("M");
    expect(p.checkout_url).toBe("https://montirex.com/cart/2:1");
    expect(p.list_price_minor).toBe(180000);
    expect(p.store.public_domain).toBe("montirex.com");
    expect(p.store.refund_policy).toMatch(/refund-policy/);
    expect(p.description).toBe("Lightweight tracksuit .");
  });

  it("skips products with nothing in stock", () => {
    const v = catalogProduct().variants.map((x) => ({ ...x, availability: { available: false } }));
    expect(toStoreProduct(catalogProduct({ variants: v }))).toBeNull();
  });

  it("sends the budget in USD cents and the ship-to country as filters", async () => {
    let sent: { params: { arguments: { catalog: { filters: unknown; query: string } } } } | undefined;
    const fetcher = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return Response.json({ jsonrpc: "2.0", id: 1, result: { structuredContent: { products: [catalogProduct()], pagination: { total_count: 470 } } } });
    }) as typeof fetch;
    const r = await searchCatalog({ query: "black tracksuit", maxPriceUsd: 100, shipsTo: "za", size: "M" }, fetcher);
    expect(sent!.params.arguments.catalog.filters).toEqual({ available: true, price: { max: 10000 }, ships_to: { country: "ZA" } });
    expect(sent!.params.arguments.catalog.query).toBe("black tracksuit size M");
    expect(r.total).toBe(470);
    expect(r.products[0].variant_title).toBe("M");
  });
});

describe("store checks", () => {
  it("recommends an established store with its own domain and a refund policy", async () => {
    const c = await checkStore(product(), { age: async () => 6.7, partner: noPartner });
    expect(c.recommendation).toBe("recommended");
    expect(c.evidence.find((e) => e.id === "AGE")?.text).toBe("Domain registered 6 years ago");
  });

  it("is cautious about a store with only a myshopify.com address or a new domain", async () => {
    expect((await checkStore(product({}, { public_domain: "x1.myshopify.com" }), { age: async () => 5, partner: noPartner })).recommendation).toBe("caution");
    const young = await checkStore(product(), { age: async () => 0.04, partner: noPartner });
    expect(young.recommendation).toBe("caution");
    expect(young.reasons).toContain("domain under a year old");
  });

  it("is cautious about a famous brand from a store that isn't the brand's own", async () => {
    const c = await checkStore(product({ title: "Nike Dri-FIT Academy Tracksuit" }), { age: async () => 7, partner: noPartner });
    expect(c.recommendation).toBe("caution");
    expect(c.evidence.find((e) => e.id === "BRAND")?.ok).toBeNull();
    const own = await checkStore(product({ title: "Nike Tech Fleece Tracksuit" }, { public_domain: "nike.com" }), { age: async () => 30, partner: noPartner });
    expect(own.recommendation).toBe("recommended");
  });

  it("says avoid for replica wording, or a famous brand sold as 'premium quality'", async () => {
    expect((await checkStore(product({ title: "Tote bag 1:1 mirror quality" }), { age: async () => 5, partner: noPartner })).recommendation).toBe("avoid");
    const c = await checkStore(product({ title: "Nike Premium Quality Zipper Tracksuit" }), { age: async () => 3, partner: noPartner });
    expect(c.recommendation).toBe("avoid");
    expect(c.reasons[0]).toBe("Nike item described with copy-seller wording");
  });

  it("marks a registered VeriChainX maker", async () => {
    const c = await checkStore(product(), { age: async () => 3, partner: async () => ({ merchant_id: "m1", name: "Montirex" }) });
    expect(c.evidence.find((e) => e.id === "ORIGIN")?.ok).toBe(true);
  });

  it("finds the registrable domain and named brands", () => {
    expect(registrableDomain("shop.novaclothing.co.uk")).toBe("novaclothing.co.uk");
    expect(registrableDomain("www.montirex.com")).toBe("montirex.com");
    expect(brandIn("Air Jordan 1 Retro")).toBe("Nike");
    expect(brandIn("Agility tracksuit")).toBeNull();
  });
});
