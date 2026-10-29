import { expect, test, type Locator, type Page } from "@playwright/test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { registerTestWallet } from "../e2e/wallet";

const WALLET = "Demo Wallet";
const buyer = Keypair.generate();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const INK = "#15233f";
const VELLUM = "#e8ecef";
const BRASS = "#a8801f";

// Lower-third caption; the video has no voiceover.
async function caption(page: Page, text: string, ms = 0) {
  await page.evaluate(
    ({ text, INK, VELLUM, BRASS }) => {
      let el = document.getElementById("demo-caption");
      if (!el) {
        el = document.createElement("div");
        el.id = "demo-caption";
        el.setAttribute("style", `position:fixed;left:28px;bottom:28px;z-index:99999;max-width:900px;padding:14px 22px;border-radius:10px;background:${INK};color:${VELLUM};font:500 21px/1.4 var(--font-body, system-ui), system-ui;box-shadow:0 10px 30px rgba(0,0,0,.25);border-left:5px solid ${BRASS};transition:opacity .3s`);
        document.body.appendChild(el);
      }
      el.textContent = text;
      el.style.opacity = text ? "1" : "0";
    },
    { text, INK, VELLUM, BRASS },
  );
  if (ms) await wait(ms);
}

// Full-screen title card.
async function card(page: Page, title: string, sub: string, ms: number) {
  await page.evaluate(
    ({ title, sub, INK, VELLUM, BRASS }) => {
      const el = document.createElement("div");
      el.id = "demo-card";
      el.setAttribute("style", `position:fixed;inset:0;z-index:100000;display:grid;place-content:center;gap:22px;padding:0 120px;background:${INK};color:${VELLUM};text-align:center`);
      el.innerHTML = `<div style="font:800 64px/1.05 var(--font-display, Impact), Impact, sans-serif;letter-spacing:.01em;text-transform:uppercase"></div><div style="font:400 26px/1.45 var(--font-body, system-ui), system-ui;color:${BRASS}"></div>`;
      (el.children[0] as HTMLElement).textContent = title;
      (el.children[1] as HTMLElement).textContent = sub;
      document.body.appendChild(el);
    },
    { title, sub, INK, VELLUM, BRASS },
  );
  await wait(ms);
  await page.evaluate(() => document.getElementById("demo-card")?.remove());
}

// Outlines what the viewer should look at.
async function spotlight(target: Locator, ms = 1500) {
  await target.scrollIntoViewIfNeeded();
  await target.evaluate((el: HTMLElement) => {
    el.style.outline = `3px solid ${"#a8801f"}`;
    el.style.outlineOffset = "4px";
    el.style.borderRadius ||= "6px";
  });
  await wait(ms);
}

async function scrollTo(page: Page, target: Locator, offset = 120) {
  await target.evaluate((el, offset) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset, behavior: "smooth" }), offset);
  await wait(1200);
}

test.beforeAll(() => {
  execFileSync("npx", ["tsx", "demo/fund.mts", buyer.publicKey.toBase58()], { stdio: "inherit", timeout: 180_000 });
});

// Seconds into the raw video: when the agent starts and finishes (edit.mts speeds up the wait between)
// and when each narration line starts (edit.mts lays its clip there).
const marks: Record<string, number> = {};
let t0 = 0;
const mark = (name: string) => (marks[name] = (Date.now() - t0) / 1000);

// Run `npx tsx demo/voice.mts` first; each line stays on screen for as long as its clip plays.
const LINES: Record<string, { caption: string; speech: string }> = Object.fromEntries(
  (JSON.parse(readFileSync("demo/narration.json", "utf8")) as { id: string; caption: string; speech: string }[]).map((l) => [l.id, l]),
);
const DURATIONS: Record<string, number> = JSON.parse(readFileSync("demo/out/voice/durations.json", "utf8"));

// Shows a line's caption and marks its start. Returns when the line has finished playing, so callers
// can act while it plays and then `await` it.
async function say(page: Page, id: string, minMs = 0) {
  mark(`line:${id}`);
  if (LINES[id].caption) await caption(page, LINES[id].caption);
  const done = wait(Math.max(DURATIONS[id] * 1000 + 500, minMs));
  return { done };
}

// Full-screen title card held for its narration line.
async function narratedCard(page: Page, id: string, title: string, sub: string) {
  mark(`line:${id}`);
  await card(page, title, sub, DURATIONS[id] * 1000 + 900);
}

test("demo", async ({ page }) => {
  t0 = Date.now();
  await page.exposeFunction("__vcxSign", (b64: string) => {
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
    tx.sign([buyer]);
    return Buffer.from(tx.serialize()).toString("base64");
  });
  await page.addInitScript(registerTestWallet, { name: WALLET, address: buyer.publicKey.toBase58(), publicKey: [...buyer.publicKey.toBytes()] });

  // 1 · Problem
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await wait(800);
  await narratedCard(page, "intro", "AI shopping agents can't tell a real seller from a copy", "Photos, storefronts and certificates are easy to clone. VeriChainX gives agents proof, on Solana.");
  let line = await say(page, "ask");

  // 2 · Ask the agent
  const input = page.locator("#need");
  await input.click();
  await input.pressSequentially("Everyday bag under $400", { delay: 70 });
  await line.done;
  await page.getByRole("button", { name: "Ask my agent" }).click();
  mark("askStart");
  line = await say(page, "tools");
  await expect(page.getByText("Your agent says")).toBeVisible({ timeout: 240_000 });
  mark("askEnd");
  await line.done;
  await caption(page, "");
  await wait(1200);
  await (await say(page, "ranked")).done;

  // 3 · The copy
  const avoid = page.locator(".sheet").filter({ has: page.locator(".label-avoid") }).filter({ hasText: "mirror quality" }).first();
  await scrollTo(page, avoid);
  line = await say(page, "copy");
  await avoid.locator("summary").first().click();
  await wait(800);
  await spotlight(avoid.getByText("NFT belongs to someone else").first(), 0);
  await line.done;
  await (await say(page, "avoid")).done;

  // 4 · Buy the genuine one
  const pick = page.locator(".sheet").filter({ has: page.locator(".label-recommended") }).first();
  await scrollTo(page, pick);
  line = await say(page, "genuine");
  const assetHref = await pick.locator('a[href^="/i/"]').first().getAttribute("href");
  await wait(1500);
  await pick.getByRole("button", { name: /Connect wallet to buy|Buy/ }).click();
  await page.getByRole("button", { name: new RegExp(WALLET) }).click();
  await line.done;
  line = await say(page, "onetx");
  await spotlight(pick.getByRole("button", { name: "Buy" }), 0);
  await line.done;
  await pick.getByRole("button", { name: "Buy" }).click();
  await page.waitForURL(/\/orders\//, { timeout: 90_000 });
  line = await say(page, "matched");
  await expect(page.getByText("Paid · NFT in your wallet")).toBeVisible({ timeout: 90_000 });
  await line.done;
  await (await say(page, "paid", 3500)).done;

  // 5 · On the explorer
  const orderId = page.url().split("/orders/")[1];
  const order = await (await page.request.get(`/api/orders/${orderId}`)).json();
  await page.goto(order.explorer);
  await page.getByText("Success").first().waitFor({ timeout: 20_000 }).catch(() => {});
  await wait(800);
  line = await say(page, "explorer", 10_000);
  await wait(2500);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 260);
    await wait(450);
  }
  await line.done;

  // 6 · The item record
  await page.goto(assetHref!);
  await page.waitForLoadState("networkidle");
  await (await say(page, "record")).done;
  await scrollTo(page, page.getByRole("heading", { name: "Origin record" }));
  await (await say(page, "hash")).done;
  const makerMarks = page.getByRole("heading", { name: "Maker's marks" });
  await scrollTo(page, makerMarks);
  await (await say(page, "marks")).done;

  // 7 · Close
  await caption(page, "");
  await narratedCard(page, "close", "VeriChainX", "Verified sellers and ownership that moves with payment, for AI shopping agents. Every offer is also a Blink. Live on Solana devnet.");
  mkdirSync("demo/out", { recursive: true });
  writeFileSync("demo/out/marks.json", JSON.stringify(marks));
});
