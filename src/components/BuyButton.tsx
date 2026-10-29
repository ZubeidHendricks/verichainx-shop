"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { api, ApiError, signAndSend } from "@/lib/client/wallet-tx";

type PayResponse = { transaction: string; message: string; order_id: string };

export function BuyButton({ offerId, label, disabled }: { offerId: string; label: string; disabled?: boolean }) {
  const wallet = useWallet();
  const { connection } = useConnection();
  const { setVisible } = useWalletModal();
  const router = useRouter();
  const [state, setState] = useState<"idle" | "preparing" | "signing" | "funding">("idle");
  const [error, setError] = useState<string | null>(null);
  const [needsUsdc, setNeedsUsdc] = useState(false);

  async function buy() {
    setError(null);
    setNeedsUsdc(false);
    if (!wallet.publicKey) {
      setVisible(true);
      return;
    }
    try {
      setState("preparing");
      const pay = await api<PayResponse>(`/api/pay/${offerId}`, { json: { account: wallet.publicKey.toBase58() } });
      setState("signing");
      await signAndSend(wallet, connection, pay.transaction);
      router.push(`/orders/${pay.order_id}`);
    } catch (err) {
      setState("idle");
      if (err instanceof ApiError && err.status === 402) setNeedsUsdc(true);
      setError((err as Error).message.replace(/^WalletSendTransactionError: /, ""));
    }
  }

  async function fund() {
    if (!wallet.publicKey) return;
    setState("funding");
    try {
      await api("/api/dev/usdc", { json: { account: wallet.publicKey.toBase58() } });
      setNeedsUsdc(false);
      setError("Added 1,000 test USDC. Buy again.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setState("idle");
    }
  }

  const busy = state !== "idle";
  return (
    <div className="flex flex-col gap-2">
      <button className="btn btn-primary" onClick={buy} disabled={disabled || busy}>
        {state === "preparing" ? "Checking the offer…" : state === "signing" ? "Approve in your wallet…" : wallet.publicKey ? label : "Connect wallet to buy"}
      </button>
      {error && (
        <p role="status" className="text-sm text-[var(--ink-soft)]">
          {error}
        </p>
      )}
      {needsUsdc && (
        <button className="btn btn-ghost" onClick={fund} disabled={busy}>
          {state === "funding" ? "Minting test USDC…" : "Get 1,000 test USDC (devnet)"}
        </button>
      )}
    </div>
  );
}
