import { describe, expect, it } from "vitest";

import { pageExtras, productFromUrl } from "@/lib/market/shopify-page";

const productJson = {
  product: {
    id: 1,
    title: "Waxed Canvas Tote",
    handle: "waxed-tote",
    body_html: "<p>Made from 18oz waxed cotton canvas.</p>",
    vendor: "My Store",
    options: [{ name: "Color" }],
    images: [{ src: "https://cdn.shopify.com/t.jpg" }],
    variants: [
      { id: 11, title: "Olive", price: "120.00", compare_at_price: "150.00" },
      { id: 12, title: "Black", price: "125.00", compare_at_price: null },
    ],
  },
};

const fetcher = (async (url: string) => {
  if (url.endsWith(".json")) return Response.json(productJson);
  if (url.endsWith("/policies/refund-policy")) return new Response("Refunds", { status: 200 });
  return new Response('<script>Shopify.currency = {"active":"GBP","rate":"1.0"};</script><script type="application/ld+json">{"aggregateRating":{"ratingValue":"4.6","reviewCount":"212"}}</script>');
}) as typeof fetch;

describe("checking any Shopify product link (MCP check_product_page)", () => {
  it("builds the product from the store's own data, in the linked variant, currency and rating", async () => {
    const p = await productFromUrl("https://shop.example.com/products/waxed-tote?variant=12", fetcher);
    expect(p).toMatchObject({ title: "Waxed Canvas Tote", variant_title: "Black", price_minor: 12500, currency: "GBP", rating: { value: 4.6, count: 212 } });
    expect(p.store.refund_policy).toBe("https://shop.example.com/policies/refund-policy");
    expect(p.checkout_url).toBe("https://shop.example.com/cart/12:1");
    const first = await productFromUrl("https://shop.example.com/products/waxed-tote", fetcher);
    expect(first.list_price_minor).toBe(15000);
  });

  it("only fetches public store links", async () => {
    for (const bad of ["http://shop.example.com/products/x", "https://127.0.0.1/products/x", "https://localhost/products/x", "https://printer.local/products/x", "https://shop.example.com/collections/all"]) {
      await expect(productFromUrl(bad, fetcher)).rejects.toThrow();
    }
  });

  it("reads currency and rating when a page has them, and nothing when it doesn't", () => {
    expect(pageExtras('"priceCurrency": "ZAR", "ratingValue": 4.2, "ratingCount": 9')).toEqual({ currency: "ZAR", rating: { value: 4.2, count: 9 } });
    expect(pageExtras("<html></html>")).toEqual({ currency: null, rating: null });
  });
});
