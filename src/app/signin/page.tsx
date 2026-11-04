"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { api } from "@/lib/client/wallet-tx";

function Finish() {
  const t = useSearchParams().get("t");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!t) return <p>This sign-in link is incomplete. Copy the whole link from the email.</p>;
  return (
    <div className="grid justify-items-start gap-4">
      <button
        className="btn btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await api<{ next: string }>("/api/signin/finish", { json: { t } });
            router.replace(r.next);
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
      {error && <p role="alert" className="text-[var(--fail)]">{error}</p>}
    </div>
  );
}

export default function SignInPage() {
  return (
    <div className="mx-auto grid max-w-xl gap-4 px-4 py-16">
      <h1 className="display text-4xl">Sign in to VeriChainX</h1>
      <Suspense fallback={null}>
        <Finish />
      </Suspense>
    </div>
  );
}
