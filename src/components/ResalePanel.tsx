"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { api, signAndSend } from "@/lib/client/wallet-tx";

// Shown on an item page when the connected wallet holds the NFT: list it for resale or take it down.
export function ResalePanel({ asset, owner, listedPrice }: { asset: string; owner: string; listedPrice: string | null }) {
  const wallet = useWallet();
  const { connection } = useConnection();
  const router = useRouter();
  const [price, setPrice] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (wallet.publicKey?.toBase58() !== owner) return null;

  async function submit(p: number | null) {
    if (!wallet.publicKey) return;
    setBusy(true);
    setStatus(p === null ? "Preparing to take it down…" : "Preparing the listing…");
    try {
      const account = wallet.publicKey.toBase58();
      const { transaction } = await api<{ transaction: string }>("/api/resale/prepare", { json: { asset, account, price: p } });
      setStatus("Approve in your wallet…");
      const sig = await signAndSend(wallet, connection, transaction);
      await connection.confirmTransaction(sig, "confirmed");
      await api("/api/resale/confirm", { json: { asset, account, price: p } });
      setStatus(p === null ? "Taken down." : "Listed. Agents on the network can now offer it.");
      router.refresh();
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sheet grid gap-3 p-4" aria-label="Resell this item">
      <p className="eyebrow">You own this item</p>
      {listedPrice ? (
        <>
          <p>Listed for resale at ${listedPrice} USDC. The NFT and its origin record go to the buyer when they pay.</p>
          <button className="btn btn-ghost" onClick={() => submit(null)} disabled={busy}>
            Take down the listing
          </button>
        </>
      ) : (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            const p = Number(price);
            if (p > 0) submit(p);
          }}
        >
          <label className="sr-only" htmlFor="resale-price">
            Price in USDC
          </label>
          <input id="resale-price" className="field" inputMode="decimal" placeholder="Price in USDC" value={price} onChange={(e) => setPrice(e.target.value)} />
          <button className="btn btn-primary shrink-0" disabled={busy || !(Number(price) > 0)}>
            List for resale
          </button>
        </form>
      )}
      {status && (
        <p role="status" className="text-sm text-[var(--ink-soft)]">
          {status}
        </p>
      )}
    </section>
  );
}
