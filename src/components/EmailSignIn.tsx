"use client";

import { useState } from "react";

import { api } from "@/lib/client/wallet-tx";

// Asks for an email address and mails a single-use sign-in link. No password, no wallet.
export function EmailSignIn({ as, label = "Email me a sign-in link" }: { as: "owner" | "seller"; label?: string }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (sent) {
    return (
      <p role="status" className="sheet p-4">
        {as === "owner"
          ? <>If we hold items for <strong>{email}</strong>, a sign-in link is on its way. It works once, for 15 minutes.</>
          : <>A sign-in link is on its way to <strong>{email}</strong>. It works once, for 15 minutes.</>}
      </p>
    );
  }
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("/api/signin", { json: { email, as } });
          setSent(true);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="sr-only" htmlFor={`signin-${as}`}>Email address</label>
      <input id={`signin-${as}`} className="field" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      <button className="btn btn-primary shrink-0" disabled={busy}>
        {busy ? "Sending…" : label}
      </button>
      {error && <p role="alert" className="text-sm text-[var(--fail)] sm:basis-full">{error}</p>}
    </form>
  );
}
