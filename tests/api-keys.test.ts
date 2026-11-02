import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { closeDb, db, schema } from "@/db";
import { accountFor, chargeCheck, createApiKey, FREE_CHECKS, keyFromToken, PRICE_PER_CHECK } from "@/lib/market/api-keys";
import { fromUsdc } from "@/lib/money";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { POST as keysPost } from "@/app/api/keys/route";
import { GET as meGet } from "@/app/api/keys/me/route";

afterAll(async () => {
  await closeDb();
});

let ip = 0;
async function mcp(name: string, args: Record<string, unknown>, key?: string, from = `10.0.0.${++ip}`) {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": from };
  if (key) headers.authorization = `Bearer ${key}`;
  const res = await mcpPost(new Request("http://x/api/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
  if (res.status !== 200) return { status: res.status };
  const text = await res.text();
  const result = JSON.parse(text.slice(text.indexOf("data: ") + 6).split("\n")[0]).result;
  return { status: 200, isError: Boolean(result.isError), text: result.content[0].text as string };
}

describe("API keys and metering", () => {
  it("issues a key once and stores only its hash", async () => {
    const res = await keysPost(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": "10.9.9.1" }, body: JSON.stringify({ name: "Test agent", contact: "dev@example.com" }) }));
    const body = await res.json();
    expect(body.key).toMatch(/^vcx_/);
    const row = await db().query.apiKeys.findFirst({ where: eq(schema.apiKeys.prefix, body.key_prefix) });
    expect(row?.keyHash).not.toContain(body.key.slice(4));
    expect((await keyFromToken(body.key))?.id).toBe(row?.id);
    expect(await keyFromToken("vcx_not-a-real-key")).toBeNull();
  });

  it("uses the free checks first, then the USDC balance, then refuses", async () => {
    const { row } = await createApiKey({ name: "Meter test" });
    for (let i = 0; i < FREE_CHECKS; i++) expect((await chargeCheck(row.id, "find_products")).cost).toBe(0n);
    await expect(chargeCheck(row.id, "find_products")).rejects.toMatchObject({ status: 402 });

    await db().update(schema.apiKeys).set({ balanceUsdc: fromUsdc(0.25) }).where(eq(schema.apiKeys.id, row.id));
    expect((await chargeCheck(row.id, "check_product_page")).cost).toBe(PRICE_PER_CHECK);
    expect((await chargeCheck(row.id, "check_product_page")).cost).toBe(PRICE_PER_CHECK);
    await expect(chargeCheck(row.id, "check_product_page")).rejects.toMatchObject({ status: 402 });

    const acct = await accountFor(row);
    expect(acct).toMatchObject({ free_checks_left_this_month: 0, balance_usdc: "$0.05", paid_checks_left: 0 });
    expect(acct.last_30_days.find((u) => u.tool === "check_product_page")).toMatchObject({ calls: 2, spent_usdc: "$0.20" });
  });

  it("resets the free allowance in a new month", async () => {
    const { row } = await createApiKey({ name: "Month test" });
    await db().update(schema.apiKeys).set({ freeMonth: "2000-01", freeUsed: FREE_CHECKS }).where(eq(schema.apiKeys.id, row.id));
    expect((await chargeCheck(row.id, "find_products")).cost).toBe(0n);
    const after = await db().query.apiKeys.findFirst({ where: eq(schema.apiKeys.id, row.id) });
    expect(after).toMatchObject({ freeMonth: new Date().toISOString().slice(0, 7), freeUsed: 1 });
  });

  it("the MCP server bills searches by key, limits anonymous callers and refuses unknown keys", async () => {
    const { key, row } = await createApiKey({ name: "MCP test" });
    // A non-Shopify link fails after billing, so no network is needed.
    expect((await mcp("check_product_page", { url: "https://example.com/not-a-product" }, key)).isError).toBe(true);
    expect((await db().query.apiUsage.findMany({ where: eq(schema.apiUsage.keyId, row.id) })).map((u) => u.tool)).toEqual(["check_product_page"]);

    const acct = await mcp("account", {}, key);
    expect(JSON.parse(acct.text!)).toMatchObject({ key_prefix: row.prefix, free_checks_left_this_month: FREE_CHECKS - 1 });

    for (let i = 0; i < 5; i++) await mcp("check_product_page", { url: "https://example.com/x" }, undefined, "10.1.1.1");
    const sixth = await mcp("check_product_page", { url: "https://example.com/x" }, undefined, "10.1.1.1");
    expect(sixth.text).toMatch(/5 searches or page checks an hour/);
    expect((await mcp("account", {})).text).toMatch(/Send an API key/);

    expect((await mcp("account", {}, "vcx_wrong")).status).toBe(401);
  });

  it("GET /api/keys/me needs a valid key", async () => {
    const { key } = await createApiKey({ name: "Me test" });
    expect((await meGet(new Request("http://x", { headers: { authorization: `Bearer ${key}` } }))).status).toBe(200);
    expect((await meGet(new Request("http://x"))).status).toBe(401);
  });
});
