import { expect, test } from "@playwright/test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { execFileSync } from "node:child_process";

const WALLET = "VCX Test Wallet";

// A Wallet Standard wallet injected into the page; signing happens in the test process.
function registerTestWallet({ name, address, publicKey }: { name: string; address: string; publicKey: number[] }) {
  const w = window as unknown as { __vcxSign: (b64: string) => Promise<string> };
  const toB64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const account = { address, publicKey: new Uint8Array(publicKey), chains: ["solana:devnet"], features: ["solana:signTransaction"] };
  let accounts: (typeof account)[] = [];
  const listeners: ((p: { accounts: typeof accounts }) => void)[] = [];
  const wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => {
          accounts = [account];
          listeners.forEach((l) => l({ accounts }));
          return { accounts };
        },
      },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => void (accounts = []) },
      "standard:events": { version: "1.0.0", on: (_: string, l: (typeof listeners)[number]) => (listeners.push(l), () => {}) },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: ["legacy", 0],
        signTransaction: async (...inputs: { transaction: Uint8Array }[]) =>
          Promise.all(inputs.map(async (i) => ({ signedTransaction: fromB64(await w.__vcxSign(toB64(i.transaction))) }))),
      },
    },
  };
  const register = ({ register }: { register: (w: unknown) => void }) => register(wallet);
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
}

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
