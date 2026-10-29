"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import Link from "next/link";
import { useEffect, useState } from "react";

import { api, signAndSend } from "@/lib/client/wallet-tx";

type Claim = { id: string; asset: string; item: { title: string; photo: string } | null; claimed: boolean; claimed_by: string | null; expires_at: string; explorer: string | null };

export function ClaimFlow({ id }: { id: string }) {
  const wallet = useWallet();
  const { connection } = useConnection();
  const { setVisible } = useWalletModal();
  const [claim, setClaim] = useState<Claim | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Claim>(`/api/claims/${id}`).then(setClaim, (e) => setStatus((e as Error).message));
  }, [id]);

  async function submit() {
    if (!wallet.publicKey) return setVisible(true);
    setBusy(true);
    setStatus("Checking your code…");
    try {
      const r = await api<{ transaction: string }>(`/api/actions/claim/${id}?code=${encodeURIComponent(code)}`, { json: { account: wallet.publicKey.toBase58() } });
      setStatus("Approve in your wallet…");
      const sig = await signAndSend(wallet, connection, r.transaction);
      setStatus("Confirming on Solana…");
      await connection.confirmTransaction(sig, "confirmed");
      setClaim(await api<Claim>(`/api/claims/${id}`));
      setStatus(null);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!claim) return <p className="text-[var(--ink-soft)]">{status ?? "Loading your claim…"}</p>;
  return (
    <div className="grid gap-8 sm:grid-cols-[240px_1fr]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {claim.item && <img src={claim.item.photo} alt="" className="aspect-square w-full rounded-[var(--radius)] object-cover" />}
      <div className="grid content-start gap-4">
        <p className="eyebrow">Ownership NFT</p>
        <h1 className="display text-5xl">{claim.item?.title ?? "Your item"}</h1>
        {claim.claimed ? (
          <p>
            Claimed. The NFT is in wallet <span className="mono">{claim.claimed_by?.slice(0, 6)}…</span>.{" "}
            <Link className="link" href={`/i/${claim.asset}`}>See the item record</Link>
          </p>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <p className="text-[var(--ink-soft)]">Enter the 6-digit code from your order email. The NFT moves to the wallet you connect, once.</p>
            <label htmlFor="code" className="sr-only">Claim code</label>
            <input id="code" className="field mono max-w-[12rem] text-lg tracking-[0.3em]" inputMode="numeric" pattern="\d{6}" maxLength={6} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <button className="btn btn-primary w-fit" disabled={busy || code.length !== 6}>
              {wallet.publicKey ? "Claim to my wallet" : "Connect wallet to claim"}
            </button>
          </form>
        )}
        {status && <p role="status" className="text-sm text-[var(--ink-soft)]">{status}</p>}
      </div>
    </div>
  );
}
