import { describe, expect, it } from "vitest";

import { chooseStoreShipping, startStoreCheckout } from "@/lib/market/shopify-checkout";

// The shape a real store's create_checkout returned (trimmed).
const checkout = (selected = "opt-best") => ({
  ucp: { version: "2026-08-25", payment_handlers: { "dev.shopify.card": [{ id: "shopify.card" }], "dev.shopify.shop_pay": [{ id: "shop_pay" }] } },
  id: "gid://shopify/Checkout/abc123?key=xyz789",
  status: "requires_escalation",
  currency: "USD",
  buyer: { email: "jane@example.com" },
  line_items: [{ id: "gid://shopify/CartLine/l1?cart=abc123", item: { id: "gid://shopify/ProductVariant/111", title: "Bifold Leather Wallet - Black", price: 4800 }, quantity: 1 }],
  discounts: { applied: [{ title: "SAVE 2 USD ON DELIVERY", amount: 200, automatic: true }] },
  totals: [
    { type: "subtotal", amount: 4800 },
    { type: "discount", amount: -200 },
    { type: "fulfillment", amount: selected === "opt-best" ? 595 : 995 },
    { type: "tax", amount: 0 },
    { type: "duty", amount: 0 },
    { type: "total", amount: selected === "opt-best" ? 5195 : 5595 },
  ],
  fulfillment: {
    methods: [
      {
        id: "m1",
        type: "shipping",
        selected_destination_id: "d1",
        destinations: [{ id: "d1", first_name: "Jane", last_name: "Smith", street_address: "123 Main Street", address_locality: "Brooklyn", address_region: "NY", postal_code: "11201", address_country: "US" }],
        groups: [
          {
            id: "g1",
            selected_option_id: selected,
            options: [
              { id: "opt-best", title: "Best Rate", description: { plain: "Welcome! | Expected delivery in 2-6 days" }, totals: [{ type: "total", amount: 595 }] },
              { id: "opt-fast", title: "A Bit Faster", description: { plain: "Expected delivery in 2-5 days" }, totals: [{ type: "total", amount: 995 }] },
            ],
          },
        ],
      },
    ],
  },
  links: [{ type: "refund_policy", url: "https://checkout.shopify.com/1/policies/2.html" }],
  messages: [{ type: "error", code: "extension_interaction_required", content: "An extension interaction is required to complete the checkout.", severity: "requires_buyer_input" }],
  expires_at: "2026-12-01T13:37:06Z",
  continue_url: "https://shop.example.com/cart/c/abc123?key=k",
});

type Call = { url: string; body: { params: { name: string; arguments: Record<string, any> } } }; // eslint-disable-line @typescript-eslint/no-explicit-any

// A fake store: /.well-known/ucp points at its MCP endpoint, and tools answer from `reply`.
function store(reply: (name: string, args: Record<string, any>) => unknown, status = 200) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/.well-known/ucp")) {
      return Response.json({ ucp: { services: { "dev.ucp.shopping": [{ transport: "mcp", endpoint: `${new URL(url).origin}/api/ucp/mcp` }] } } });
    }
    const body = JSON.parse(String(init?.body));
    calls.push({ url, body });
    const out = reply(body.params.name, body.params.arguments);
    return Response.json(out && typeof out === "object" && "error" in out ? { jsonrpc: "2.0", id: 1, ...out } : { jsonrpc: "2.0", id: 1, result: { structuredContent: out } }, { status, headers: status === 429 ? { "retry-after": "12" } : {} });
  }) as typeof fetch;
  return { fetcher, calls };
}

const address = { first_name: "Jane", last_name: "Smith", street_address: "123 Main Street", address_locality: "Brooklyn", address_region: "NY", postal_code: "11201", address_country: "us" };

describe("Shopify store checkout", () => {
  it("opens a checkout with the shopper's details and returns the delivered price", async () => {
    const s = store(() => checkout());
    const c = await startStoreCheckout({ store_domain: "Shop.example.com", variant_id: "gid://shopify/ProductVariant/111", email: "jane@example.com", address, consent: { share_data: false } }, s.fetcher);

    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].url).toBe("https://shop.example.com/api/ucp/mcp");
    const args = s.calls[0].body.params.arguments;
    expect(s.calls[0].body.params.name).toBe("create_checkout");
    expect(args.meta["ucp-agent"].profile).toMatch(/^https:\/\//);
    expect(args.checkout.line_items).toEqual([{ quantity: 1, item: { id: "gid://shopify/ProductVariant/111" } }]);
    expect(args.checkout.fulfillment.methods[0].destinations[0]).toMatchObject({ address_country: "US", postal_code: "11201" });
    // Only the choice the shopper made is sent, marked as theirs.
    expect(args.checkout.buyer.consent).toEqual({ "dev.ucp.consent.sale_or_sharing": { granted: false, source: "platform", description: expect.any(String) } });

    expect(c.totals).toMatchObject({ subtotal: "$48", discount: "$2", shipping: "$5.95", tax: "$0", duty: null, total: "$51.95", total_minor: 5195 });
    expect(c.discounts).toEqual(["SAVE 2 USD ON DELIVERY"]);
    expect(c.shipping_options).toEqual([
      { id: "opt-best", title: "Best Rate", delivery: "Expected delivery in 2-6 days", price: "$5.95", selected: true },
      { id: "opt-fast", title: "A Bit Faster", delivery: "Expected delivery in 2-5 days", price: "$9.95", selected: false },
    ]);
    expect(c.payment_options).toEqual(["Card", "Shop Pay"]);
    expect(c.notes[0]).toMatch(/extension interaction/);
    expect(new URL(c.continue_url).searchParams.get("utm_source")).toBe("verichainx");
    expect(c.policies).toEqual([{ type: "refund_policy", url: "https://checkout.shopify.com/1/policies/2.html" }]);
  });

  it("sends no consent when the shopper chose nothing", async () => {
    const s = store(() => checkout());
    await startStoreCheckout({ store_domain: "shop2.example.com", variant_id: "111", email: "jane@example.com", address }, s.fetcher);
    expect(s.calls[0].body.params.arguments.checkout.buyer).toEqual({ email: "jane@example.com" });
  });

  it("refuses internal hosts and bad ids without calling anything", async () => {
    const s = store(() => checkout());
    for (const store_domain of ["localhost", "10.0.0.1", "printer.local", "metadata.internal"]) {
      await expect(startStoreCheckout({ store_domain, variant_id: "111", email: "a@b.co", address }, s.fetcher)).rejects.toMatchObject({ status: 400 });
    }
    await expect(startStoreCheckout({ store_domain: "shop.example.com", variant_id: "gid://shopify/Product/1", email: "a@b.co", address }, s.fetcher)).rejects.toThrow(/variant id/);
    expect(s.calls).toHaveLength(0);
  });

  it("reports store errors and rate limits", async () => {
    const bad = store(() => ({ error: { code: -32000, message: "AuthenticationFailed", data: "Missing required buyer IP header." } }));
    await expect(startStoreCheckout({ store_domain: "shop3.example.com", variant_id: "111", email: "a@b.co", address }, bad.fetcher)).rejects.toThrow(/Missing required buyer IP header/);
    const gone = store(() => ({ messages: [{ type: "error", content: "Variant is unavailable" }] }));
    await expect(startStoreCheckout({ store_domain: "shop4.example.com", variant_id: "111", email: "a@b.co", address }, gone.fetcher)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Variant is unavailable/) });
    const busy = store(() => ({}), 429);
    await expect(startStoreCheckout({ store_domain: "shop5.example.com", variant_id: "111", email: "a@b.co", address }, busy.fetcher)).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/12 seconds/) });
  });

  it("changes the shipping option, sending back the whole checkout", async () => {
    const s = store((name, args) => (name === "get_checkout" ? checkout() : checkout(args.checkout.fulfillment.methods[0].groups[0].selected_option_id)));
    const c = await chooseStoreShipping({ store_domain: "shop.example.com", checkout_id: "gid://shopify/Checkout/abc123?key=xyz789", shipping_option_id: "opt-fast" }, s.fetcher);
    expect(s.calls.map((x) => x.body.params.name)).toEqual(["get_checkout", "update_checkout"]);
    const update = s.calls[1].body.params.arguments;
    expect(update.id).toBe("gid://shopify/Checkout/abc123?key=xyz789");
    expect(update.checkout).toMatchObject({
      currency: "USD",
      line_items: [{ quantity: 1, item: { id: "gid://shopify/ProductVariant/111" } }],
      buyer: { email: "jane@example.com" },
      fulfillment: { methods: [{ type: "shipping", selected_destination_id: "d1", groups: [{ id: "g1", selected_option_id: "opt-fast" }] }] },
    });
    expect(c.totals.total).toBe("$55.95");
    expect(c.shipping_options.find((o) => o.selected)?.id).toBe("opt-fast");

    await expect(chooseStoreShipping({ store_domain: "shop.example.com", checkout_id: "gid://shopify/Checkout/abc123?key=xyz789", shipping_option_id: "nope" }, s.fetcher)).rejects.toThrow(/isn't offered/);
    await expect(chooseStoreShipping({ store_domain: "shop.example.com", checkout_id: "../../admin", shipping_option_id: "opt-fast" }, s.fetcher)).rejects.toThrow(/checkout id/);
  });
});
