import { expect, test, type Locator, type Page } from "@playwright/test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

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
        el.setAttribute("style", `position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:99999;max-width:980px;padding:14px 22px;border-radius:10px;background:${INK};color:${VELLUM};font:500 21px/1.4 var(--font-body, system-ui), system-ui;box-shadow:0 10px 30px rgba(0,0,0,.25);border-left:5px solid ${BRASS};transition:opacity .3s`);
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

// Seconds into the video where the agent starts and finishes; edit.mts speeds up the wait between.
const marks: Record<string, number> = {};
let t0 = 0;
const mark = (name: string) => (marks[name] = (Date.now() - t0) / 1000);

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
  await card(page, "AI shopping agents can't tell a real seller from a copy", "Photos, storefronts and certificates are easy to clone. VeriChainX Sol gives agents proof, on Solana.", 6000);
  await caption(page, "A shopper asks their agent for a bag. Merchants' agents answer with signed offers.", 2500);

  // 2 · Ask the agent
  const input = page.locator("#need");
  await input.click();
  await input.pressSequentially("Everyday bag under $400", { delay: 70 });
  await wait(600);
  await page.getByRole("button", { name: "Ask my agent" }).click();
  mark("askStart");
  await caption(page, "Muse Spark drives the tools: seller domains, offer signatures, NFT owners on Solana devnet, origin records and photos.");
  await expect(page.getByText("Your agent says")).toBeVisible({ timeout: 240_000 });
  mark("askEnd");
  await caption(page, "");
  await wait(1500);
  await caption(page, "Every offer comes back ranked, with evidence. The labels come from code, not the model.", 5000);

  // 3 · The copy
  const avoid = page.locator(".sheet").filter({ has: page.locator(".label-avoid") }).filter({ hasText: "mirror quality" }).first();
  await scrollTo(page, avoid);
  await caption(page, "A copier lists the real tote's NFT at $149. The NFT is in the maker's wallet, not the copier's.");
  await avoid.locator("summary").first().click();
  await wait(800);
  await spotlight(avoid.getByText("NFT belongs to someone else").first(), 4500);
  await caption(page, "So the agent says Avoid, and the server won't build a purchase for it.", 4000);

  // 4 · Buy the genuine one
  const pick = page.locator(".sheet").filter({ has: page.locator(".label-recommended") }).first();
  await scrollTo(page, pick);
  await caption(page, "The genuine items pass every check. Buying takes one wallet signature.", 3000);
  const assetHref = await pick.locator('a[href^="/i/"]').first().getAttribute("href");
  await pick.getByRole("button", { name: /Connect wallet to buy|Buy/ }).click();
  await page.getByRole("button", { name: new RegExp(WALLET) }).click();
  await wait(1200);
  await caption(page, "One transaction: USDC to the maker, a 1% fee to the network, and the item's NFT to the buyer.");
  await spotlight(pick.getByRole("button", { name: "Buy" }), 1500);
  await pick.getByRole("button", { name: "Buy" }).click();
  await page.waitForURL(/\/orders\//, { timeout: 90_000 });
  await caption(page, "The order is matched on chain by its reference key.");
  await expect(page.getByText("Paid · NFT in your wallet")).toBeVisible({ timeout: 90_000 });
  await caption(page, "Paid. The NFT is in the buyer's wallet.", 4500);

  // 5 · On the explorer
  const orderId = page.url().split("/orders/")[1];
  const order = await (await page.request.get(`/api/orders/${orderId}`)).json();
  await page.goto(order.explorer);
  await page.getByText("Success").first().waitFor({ timeout: 20_000 }).catch(() => {});
  await wait(1000);
  await caption(page, "On Solana devnet: one transaction with the USDC transfer, the fee, the Core NFT transfer and the order memo.", 3000);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 260);
    await wait(450);
  }
  await wait(3500);

  // 6 · The item record
  await page.goto(assetHref!);
  await page.waitForLoadState("networkidle");
  await caption(page, "The item's public record: who made it, who owns it now, and the origin record anyone can re-check.", 4500);
  await scrollTo(page, page.getByRole("heading", { name: "Origin record" }));
  await caption(page, "The registration hash is anchored on Solana and recomputed from the stored record.", 4500);
  const makerMarks = page.getByRole("heading", { name: "Maker's marks" });
  if (await makerMarks.isVisible().catch(() => false)) {
    await scrollTo(page, makerMarks);
    await caption(page, "At registration, Muse Spark picked the maker's marks and SAM 3.1 cropped them. Agents compare every listing against these.", 5500);
  }

  // 7 · Close
  await caption(page, "");
  await card(page, "VeriChainX Sol", "Verified sellers and ownership that moves with payment, for AI shopping agents. Every offer is also a Blink. Live on Solana devnet.", 6000);
  mkdirSync("demo/out", { recursive: true });
  writeFileSync("demo/out/marks.json", JSON.stringify(marks));
});
