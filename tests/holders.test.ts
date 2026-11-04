import { Keypair } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { closeDb, db, schema } from "@/db";
import { createClaim, emailHash } from "@/lib/market/claims";
import { finishSignIn, holderFor, holdingsFor, keepClaim, moveToWallet, sendSignInLink, type SendDeps } from "@/lib/market/holders";
import { createMerchant } from "@/lib/market/merchants";
import { openSession, sealSession } from "@/lib/session";
import type { AssetInfo } from "@/lib/solana/assets";

afterAll(async () => {
  await closeDb();
});

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const tokenIn = (body: string) => /\/signin\?t=([\w-]+)/.exec(body)?.[1] ?? "";
const lastMail = async (to: string) => (await db().query.outbox.findMany({ where: eq(schema.outbox.to, to), orderBy: (o, { desc }) => [desc(o.createdAt)] }))[0];

describe("sessions", () => {
  it("keeps shopper and merchant sessions apart", () => {
    const h = sealSession("h-1", Date.now(), "h");
    expect(openSession(h, Date.now(), "h")).toBe("h-1");
    expect(openSession(h)).toBeNull();
    expect(openSession(sealSession("m-1"), Date.now(), "h")).toBeNull();
  });
});

describe("email sign-in", () => {
  it("signs a seller in without a wallet, once per link, to the same account each time", async () => {
    const email = `seller-${uniq()}@example.com`;
    expect(await sendSignInLink(email, "seller")).toBe(true);
    const t = tokenIn((await lastMail(email)).body);
    const first = await finishSignIn(t);
    expect(first.as).toBe("seller");
    const merchant = first.as === "seller" ? first.merchant : null;
    expect(merchant).toMatchObject({ ownerEmailHash: emailHash(email), ownerWallet: null, payoutWallet: null });
    await expect(finishSignIn(t)).rejects.toMatchObject({ status: 401 });

    await sendSignInLink(email.toUpperCase(), "seller");
    const again = await finishSignIn(tokenIn((await lastMail(email.toUpperCase())).body));
    expect(again.as === "seller" && again.merchant.id).toBe(merchant!.id);
  });

  it("only mails shoppers we hold something for", async () => {
    const email = `nobody-${uniq()}@example.com`;
    expect(await sendSignInLink(email, "owner")).toBe(false);
    expect(await lastMail(email)).toBeUndefined();

    const holder = await holderFor(emailHash(email));
    expect(await holderFor(emailHash(email))).toMatchObject({ id: holder.id, wallet: holder.wallet });
    expect(await sendSignInLink(email, "owner")).toBe(true);
    const r = await finishSignIn(tokenIn((await lastMail(email)).body));
    expect(r.as === "owner" && r.holder.id).toBe(holder.id);
  });
});

async function heldItem() {
  const merchant = await createMerchant({ name: `Held ${uniq()}`, domain: `held-${uniq()}.example` });
  const holder = await holderFor(emailHash(`owner-${uniq()}@example.com`));
  const asset = Keypair.generate().publicKey.toBase58();
  const [item] = await db()
    .insert(schema.items)
    .values({ merchantId: merchant.id, title: "Waxed field jacket (M)", priceUsdc: 180_000_000n, photos: ["https://cdn.example.com/j.jpg"], asset, status: "sold", serial: 1, heldFor: holder.id })
    .returning();
  const info = { address: asset, owner: holder.wallet, collection: Keypair.generate().publicKey.toBase58(), transferDelegate: null } as unknown as AssetInfo;
  return { merchant, holder, item, info };
}

describe("custody", () => {
  it("lists held items and moves one to the owner's own wallet, paid by VeriChainX", async () => {
    const { holder, item, info } = await heldItem();
    expect((await holdingsFor(holder)).map((h) => h.id)).toEqual([item.id]);

    const sent: { ixs: number; signers: string[] }[] = [];
    const deps: SendDeps = { asset: async () => info, send: async (ixs, signers) => (sent.push({ ixs: ixs.length, signers: signers.map((s) => s.publicKey.toBase58()) }), "sig-move") };
    const mine = Keypair.generate().publicKey.toBase58();
    expect(await moveToWallet(holder, item.id, ` ${mine} `, deps)).toEqual({ sig: "sig-move", to: mine });
    // The held wallet signs as owner (the fee payer is added by the sender), then it's no longer held.
    expect(sent).toEqual([{ ixs: 2, signers: [holder.wallet] }]);
    expect(await holdingsFor(holder)).toEqual([]);
    await expect(moveToWallet(holder, item.id, mine, deps)).rejects.toMatchObject({ status: 404 });
  });

  it("refuses bad addresses, held wallets and other people's items", async () => {
    const a = await heldItem();
    const b = await heldItem();
    const deps: SendDeps = { asset: async () => a.info, send: async () => "never" };
    await expect(moveToWallet(a.holder, a.item.id, "not-an-address", deps)).rejects.toThrow(/isn't a Solana wallet/);
    await expect(moveToWallet(a.holder, a.item.id, b.holder.wallet, deps)).rejects.toThrow(/VeriChainX holds/);
    await expect(moveToWallet(b.holder, a.item.id, Keypair.generate().publicKey.toBase58(), deps)).rejects.toMatchObject({ status: 404 });
    // On chain it has already left the held wallet.
    const gone: SendDeps = { asset: async () => ({ ...a.info, owner: Keypair.generate().publicKey.toBase58() }), send: async () => "never" };
    await expect(moveToWallet(a.holder, a.item.id, Keypair.generate().publicKey.toBase58(), gone)).rejects.toMatchObject({ status: 409 });
  });

  it("checks the claim code before keeping anything", async () => {
    const { merchant, item } = await heldItem();
    const email = `claimer-${uniq()}@example.com`;
    const claim = await createClaim({ item, merchant, shopifyOrderId: `ord-${uniq()}`, email });
    const send = async () => {
      throw new Error("must not send");
    };
    await expect(keepClaim(claim!.id, "000000", { send })).rejects.toMatchObject({ status: 403 });
    const row = await db().query.claims.findFirst({ where: eq(schema.claims.id, claim!.id) });
    expect(row).toMatchObject({ attempts: 1, claimedBy: null, txSig: null });
    expect((await lastMail(email)).body).toMatch(/no app or wallet to set up/);
  });
});
