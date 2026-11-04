"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/client/wallet-tx";
import { EmailSignIn } from "./EmailSignIn";

type Held = { id: string; title: string; photo: string | null; asset: string; serial: number | null; certified: boolean; store: string | null; store_domain: string | null; registered_at: string };
type Mine = { signed_in: boolean; items: Held[] };

// Items VeriChainX holds for a shopper who signed in by email. No wallet needed to own them.
export function MyItems() {
  const [mine, setMine] = useState<Mine | null>(null);
  const refresh = useCallback(() => api<Mine>("/api/mine").then(setMine), []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!mine) return <p className="text-[var(--ink-soft)]">Loading…</p>;
  if (!mine.signed_in) {
    return (
      <section className="grid max-w-2xl gap-5">
        <h1 className="display text-[clamp(2.5rem,7vw,4.5rem)]">Your items</h1>
        <p className="text-lg text-[var(--ink-soft)]">
          When you buy a certified product, it&apos;s registered to you as its owner. We keep the record safe for you, so there&apos;s no wallet or app
          to set up. Sign in with the email address you used at checkout.
        </p>
        <EmailSignIn as="owner" />
      </section>
    );
  }

  return (
    <section className="grid gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Registered to you</p>
          <h1 className="display mt-1 text-5xl">Your items</h1>
        </div>
        <button
          className="btn btn-ghost"
          onClick={async () => {
            await api("/api/mine", { method: "DELETE" });
            refresh();
          }}
        >
          Sign out
        </button>
      </div>
      {mine.items.length === 0 ? (
        <p className="text-[var(--ink-soft)]">Nothing is registered to you right now. Items you moved to your own wallet are no longer listed here.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {mine.items.map((i) => (
            <Item key={i.id} item={i} onMoved={refresh} />
          ))}
        </ul>
      )}
      <p className="max-w-2xl text-sm text-[var(--ink-soft)]">
        Each ownership record is an NFT on Solana that VeriChainX holds for you and pays the fees for. You never need to touch it. If you use a crypto
        wallet, you can move a record into it; after that, it&apos;s yours to look after.
      </p>
    </section>
  );
}

function Item({ item, onMoved }: { item: Held; onMoved: () => void }) {
  const [moving, setMoving] = useState(false);
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <li className="sheet grid grid-cols-[96px_1fr] gap-4 p-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {item.photo ? <img src={item.photo} alt="" className="aspect-square w-full rounded-[var(--radius)] object-cover" /> : <span />}
      <div className="grid content-start gap-1.5">
        <p className="font-semibold">{item.title}</p>
        <p className="text-sm text-[var(--ink-soft)]">
          {item.store ?? "Store"}
          {item.serial ? ` · no. ${item.serial}` : ""} · {new Date(item.registered_at).toLocaleDateString()}
        </p>
        {item.certified && <p className="text-sm">Certified genuine by VeriChainX</p>}
        <div className="flex flex-wrap gap-x-4 text-sm">
          <Link className="link" href={`/i/${item.asset}`}>See the record</Link>
          {!moving && (
            <button className="link" onClick={() => setMoving(true)}>
              Move to my own wallet
            </button>
          )}
        </div>
        {moving && (
          <form
            className="mt-2 grid gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setStatus("Moving it on Solana…");
              try {
                await api("/api/mine/move", { json: { item_id: item.id, address } });
                setStatus(null);
                onMoved();
              } catch (err) {
                setStatus((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="grid gap-1 text-sm">
              Your Solana wallet address
              <input className="field mono" required value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>
            <p className="text-xs text-[var(--ink-soft)]">Once it&apos;s moved, VeriChainX can&apos;t get it back for you. Check the address.</p>
            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={busy || !address}>Move it</button>
              <button type="button" className="btn btn-ghost" onClick={() => setMoving(false)}>Cancel</button>
            </div>
          </form>
        )}
        {status && <p role="status" className="text-sm text-[var(--ink-soft)]">{status}</p>}
      </div>
    </li>
  );
}
