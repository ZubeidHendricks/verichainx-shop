import { expect, test } from "@playwright/test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { execFileSync } from "node:child_process";

import { registerTestWallet } from "./wallet";

const WALLET = "VCX Test Wallet";

const buyer = Keypair.generate();
let asset = "";

test.beforeAll(() => {
  const out = execFileSync("npx", ["tsx", "e2e/seed.mts", buyer.publicKey.toBase58()], { encoding: "utf8", timeout: 240_000 });
  asset = JSON.parse(out.trim().split("\n").at(-1)!).asset;
});

test("a shopper buys a registered item with one wallet signature", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.exposeFunction("__vcxSign", (b64: string) => {
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
    tx.sign([buyer]);
    return Buffer.from(tx.serialize()).toString("base64");
  });
  await page.addInitScript(registerTestWallet, { name: WALLET, address: buyer.publicKey.toBase58(), publicKey: [...buyer.publicKey.toBytes()] });

  await page.goto(`/i/${asset}`);
  await expect(page.getByRole("heading", { level: 1, name: "Woven market basket" })).toBeVisible();
  await expect(page.getByText("For sale by the maker")).toBeVisible();

  await page.getByRole("button", { name: "Connect wallet to buy" }).click();
  await page.getByRole("button", { name: new RegExp(WALLET) }).click();
  await page.getByRole("button", { name: "Buy for $20.00 USDC" }).click();

  await page.waitForURL(/\/orders\//, { timeout: 60_000 });
  await expect(page.getByText("Paid · NFT in your wallet")).toBeVisible({ timeout: 60_000 });

  const record = await (await page.request.get(`/api/verify/${asset}`)).json();
  expect(record.owner).toBe(buyer.publicKey.toBase58());
  expect(errors).toEqual([]);
});
