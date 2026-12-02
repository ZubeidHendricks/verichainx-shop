// A stand-in Shopify store for the end-to-end tests, on 127.0.0.1 only.
//
// The HeyBuddy API talks to it as if it were a store's Admin API (run the API with
// SHOPIFY_API_BASE_OVERRIDE=http://127.0.0.1:<port>, which the API honours for loopback only).
// A draft order's invoice_url is a checkout page here with a "Pay now" button, standing in for
// Shopify's checkout. Nothing is charged.
//
// Usage: node fake-shopify.mjs <port> <prices.json>   prices.json: {"<variant id>": price, ...}
import http from "node:http";
import fs from "node:fs";

const port = Number(process.argv[2] ?? 8790);
const prices = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const API = "/admin/api/2026-10";
const drafts = new Map(); // id -> { total, currency, paid, orderId, name }
let nextDraft = 987000;
let completedByApi = 0; // a party's order must never be marked paid through the API

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const read = (req) => new Promise((ok) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => ok(b ? JSON.parse(b) : {}));
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const p = url.pathname;
  console.log(req.method, p);

  if (p === `${API}/draft_orders.json` && req.method === "POST") {
    if (!req.headers["x-shopify-access-token"]) return json(res, 401, {});
    const { draft_order: d } = await read(req);
    const total = (d.line_items ?? []).reduce((s, l) => s + (prices[String(l.variant_id)] ?? 0) * l.quantity, 0);
    const id = nextDraft++;
    drafts.set(id, { total, currency: "USD", paid: false, orderId: null, name: null });
    return json(res, 201, { draft_order: {
      id, total_price: total.toFixed(2), currency: "USD",
      invoice_url: `http://127.0.0.1:${port}/checkout/${id}`,
    } });
  }

  let m;
  if ((m = p.match(new RegExp(`^${API}/draft_orders/(\\d+)\\.json$`)))) {
    const d = drafts.get(Number(m[1]));
    if (!d) return json(res, 404, {});
    if (req.method === "DELETE") { drafts.delete(Number(m[1])); return json(res, 200, {}); }
    return json(res, 200, { draft_order: { id: Number(m[1]), status: d.paid ? "completed" : "open", order_id: d.orderId } });
  }
  if ((m = p.match(new RegExp(`^${API}/draft_orders/(\\d+)/complete\\.json$`)))) {
    completedByApi++;
    return json(res, 403, { errors: "Party orders are paid at checkout" });
  }
  if ((m = p.match(new RegExp(`^${API}/orders/(\\d+)\\.json$`)))) {
    const d = [...drafts.values()].find((x) => x.orderId === Number(m[1]));
    if (!d) return json(res, 404, {});
    return json(res, 200, { order: { name: d.name, total_price: d.total.toFixed(2), currency: d.currency } });
  }

  // The checkout page and its Pay button.
  if ((m = p.match(/^\/checkout\/(\d+)(\/pay)?$/))) {
    const id = Number(m[1]);
    const d = drafts.get(id);
    if (!d) { res.writeHead(404); return res.end("No such checkout"); }
    if (m[2] && req.method === "POST") {
      d.paid = true;
      d.orderId = 555000000 + id;
      d.name = `#${1000 + (id % 1000)}`;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:17px -apple-system,sans-serif;margin:24px;color:#111}h1{font-size:24px}
button{width:100%;padding:16px;font-size:18px;border:0;border-radius:12px;background:#5a31f4;color:#fff}
.note{color:#666;font-size:14px}</style>
<p class="note">Test store (stand-in for Shopify checkout). No money is charged.</p>
${d.paid
  ? `<h1>Thank you!</h1><p>Order ${d.name} is paid: $${d.total.toFixed(2)}.</p>`
  : `<h1>Checkout</h1><p>Order total: <b>$${d.total.toFixed(2)}</b></p>
     <form method="post" action="/checkout/${id}/pay"><button type="submit">Pay now</button></form>`}`);
  }

  if (p === "/stats") return json(res, 200, { drafts: drafts.size, completedByApi });
  json(res, 404, {});
}).listen(port, "127.0.0.1", () => console.log(`fake shopify on ${port}`));
