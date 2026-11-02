"use client";

import { useState } from "react";

// Creates a developer API key and shows it once.
export function ApiKeyForm() {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, ...(contact ? { contact } : {}) }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't create a key");
      setKey(body.key);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (key) {
    return (
      <div className="raised grid gap-3 p-4">
        <p className="font-semibold">Your API key</p>
        <code className="mono break-all rounded-lg bg-[var(--vellum)] p-3">{key}</code>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => navigator.clipboard.writeText(key).then(() => setCopied(true))}
          >
            {copied ? "Copied" : "Copy key"}
          </button>
          <p className="text-sm text-[var(--ink-soft)]">Store it now. It isn&apos;t shown again.</p>
        </div>
      </div>
    );
  }

  return (
    <form className="raised grid gap-3 p-4" onSubmit={create}>
      <label className="grid gap-1 text-sm font-semibold">
        Agent or app name
        <input className="field" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="My shopping agent" />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Email (optional, for usage notices)
        <input className="field" type="email" maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="you@example.com" />
      </label>
      {error && <p className="text-sm text-[var(--fail)]">{error}</p>}
      <button className="btn btn-primary justify-self-start" disabled={busy}>
        {busy ? "Creating…" : "Create API key"}
      </button>
    </form>
  );
}
