"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import bs58 from "bs58";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/client/wallet-tx";
import { formatUsdc } from "@/lib/money";

type Me = {
  merchant: null | {
    id: string;
    name: string;
    domain: string | null;
    domain_verified: boolean;
    txt: { name: string; value: string } | null;
    payout_wallet: string;
    vault_wallet: string;
    owner_wallet: string | null;
    agent_pubkey: string;
    collection: string | null;
    shopify_shop: string | null;
  };
  items: { id: string; title: string; asset: string | null; status: string; price_units: string; photo: string; marks: number }[];
  orders: { id: string; status: string; amountUsdc: string; asset: string; buyerWallet: string; createdAt: string }[];
};

const STATUS_LABEL: Record<string, string> = { draft: "Not listed", listed: "Listed", sold: "Sold", delisted: "Not listed" };

export function MerchantDashboard() {
  const [me, setMe] = useState<Me | null>(null);
  const refresh = useCallback(() => api<Me>("/api/merchants/me").then(setMe), []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!me) return <p className="text-[var(--ink-soft)]">Loading…</p>;
  if (!me.merchant) return <SignIn onDone={refresh} />;
  return (
    <div className="grid gap-10">
      <Header me={me} onChange={refresh} />
      <DomainCard me={me} onChange={refresh} />
      <RegisterItem onDone={refresh} />
      <Items me={me} onChange={refresh} />
      <Orders me={me} onChange={refresh} />
    </div>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const wallet = useWallet();
  const { setVisible } = useWalletModal();
  const [status, setStatus] = useState<string | null>(null);

  async function signIn() {
    if (!wallet.publicKey) return setVisible(true);
    if (!wallet.signMessage) return setStatus("This wallet can't sign messages. Try Phantom or Solflare.");
    try {
      const address = wallet.publicKey.toBase58();
      const { nonce, message } = await api<{ nonce: string; message: string }>(`/api/merchants/siws?address=${address}`);
      setStatus("Sign the message in your wallet…");
      const sig = await wallet.signMessage(new TextEncoder().encode(message));
      await api("/api/merchants/siws", { json: { address, nonce, signature: bs58.encode(sig) } });
      setStatus(null);
      onDone();
    } catch (err) {
      setStatus((err as Error).message);
    }
  }

  return (
    <section className="grid max-w-2xl gap-5">
      <h1 className="display text-[clamp(2.5rem,7vw,4.5rem)]">Register what you make. Get paid when it sells.</h1>
      <p className="text-lg text-[var(--ink-soft)]">
        Each item you register gets an ownership NFT and an origin record built from its own marks. Shoppers&apos; agents find your offers, check them,
        and pay you in USDC; the NFT goes to the buyer in the same transaction.
      </p>
      <div className="flex flex-wrap gap-3">
        <button className="btn btn-primary" onClick={signIn}>
          {wallet.publicKey ? "Sign in with this wallet" : "Connect wallet to sign in"}
        </button>
        <Link className="btn btn-ghost" href="/partners">
          I sell on Shopify
        </Link>
      </div>
      {status && <p role="status" className="text-[var(--ink-soft)]">{status}</p>}
    </section>
  );
}

function Header({ me, onChange }: { me: Me; onChange: () => void }) {
  const m = me.merchant!;
  const [name, setName] = useState(m.name);
  const [payout, setPayout] = useState(m.payout_wallet);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{m.domain_verified ? `Verified seller · ${m.domain}` : "Seller not verified yet"}</p>
          <h1 className="display mt-1 text-5xl">{m.name}</h1>
        </div>
        <button
          className="btn btn-ghost"
          onClick={async () => {
            await api("/api/merchants/logout", { json: {} });
            onChange();
          }}
        >
          Sign out
        </button>
      </div>
      <form
        className="sheet grid gap-3 p-4 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("/api/merchants/profile", { json: { name, payout_wallet: payout } });
            setSaved("Saved");
            onChange();
          } catch (err) {
            setSaved((err as Error).message);
          }
        }}
      >
        <label className="grid gap-1 text-sm">
          Store name
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          USDC payout wallet
          <input className="field mono" value={payout} onChange={(e) => setPayout(e.target.value)} />
        </label>
        <button className="btn btn-primary">Save</button>
        {saved && <p role="status" className="text-sm text-[var(--ink-soft)] sm:col-span-3">{saved}</p>}
      </form>
      <p className="text-sm text-[var(--ink-soft)]">
        Your items are held in a store vault (<span className="mono">{m.vault_wallet.slice(0, 6)}…</span>) until they sell, so agents can settle sales without your keys. Offers are
        signed by your agent key <span className="mono">{m.agent_pubkey.slice(0, 6)}…</span>.
      </p>
    </section>
  );
}

function DomainCard({ me, onChange }: { me: Me; onChange: () => void }) {
  const m = me.merchant!;
  const [domain, setDomain] = useState(m.domain ?? "");
  const [status, setStatus] = useState<string | null>(null);
  if (m.domain_verified && m.domain) return null;
  return (
    <section className="sheet grid gap-3 p-5" aria-labelledby="domain-h">
      <h2 id="domain-h" className="display text-2xl">Verify your store domain</h2>
      <p className="text-[var(--ink-soft)]">Agents only recommend verified sellers. Add a DNS TXT record to prove the domain is yours.</p>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("/api/merchants/domain", { json: { domain } });
            setStatus(null);
            onChange();
          } catch (err) {
            setStatus((err as Error).message);
          }
        }}
      >
        <label className="sr-only" htmlFor="domain">Domain</label>
        <input id="domain" className="field" placeholder="yourstore.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
        <button className="btn btn-ghost shrink-0">Set domain</button>
      </form>
      {m.txt && (
        <div className="grid gap-2">
          <p className="text-sm">Add this TXT record, then check:</p>
          <dl className="mono grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-[var(--vellum)] p-3">
            <dt className="text-[var(--ink-soft)]">Name</dt>
            <dd className="break-all">{m.txt.name}</dd>
            <dt className="text-[var(--ink-soft)]">Value</dt>
            <dd className="break-all">{m.txt.value}</dd>
          </dl>
          <button
            className="btn btn-primary w-fit"
            onClick={async () => {
              setStatus("Looking up DNS…");
              try {
                const r = await api<{ verified: boolean }>("/api/merchants/domain/verify", { json: {} });
                setStatus(r.verified ? "Verified." : "Record not found yet. DNS changes can take a few minutes.");
                onChange();
              } catch (err) {
                setStatus((err as Error).message);
              }
            }}
          >
            Check DNS record
          </button>
        </div>
      )}
      {status && <p role="status" className="text-sm text-[var(--ink-soft)]">{status}</p>}
    </section>
  );
}

function RegisterItem({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  return (
    <section className="grid gap-4" aria-labelledby="register-h">
      <div>
        <h2 id="register-h" className="display text-3xl">Register an item</h2>
        <p className="text-[var(--ink-soft)]">
          Add 2–4 clear photos, including close-ups of stamps, tags, stitching or hardware. The marks found in them become the item&apos;s fingerprint.
        </p>
      </div>
      <form
        className="sheet grid gap-3 p-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          setBusy(true);
          setStatus("Finding the item's marks, anchoring the origin record and minting the NFT. This takes about a minute…");
          try {
            const r = await api<{ asset: string; fingerprint: { marks: unknown[] } }>("/api/items", { method: "POST", body: new FormData(form) });
            setStatus(`Registered with ${r.fingerprint.marks.length} marks.`);
            form.reset();
            onDone();
          } catch (err) {
            setStatus((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="grid gap-1 text-sm">
          Title
          <input className="field" name="title" required minLength={2} maxLength={80} />
        </label>
        <label className="grid gap-1 text-sm">
          Price (USDC)
          <input className="field" name="price" inputMode="decimal" required />
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">
          Description
          <textarea className="field min-h-24" name="description" maxLength={1000} />
        </label>
        <label className="grid gap-1 text-sm">
          Category
          <input className="field" name="category" placeholder="bags" />
        </label>
        <label className="grid gap-1 text-sm">
          Photos (1–4)
          <input className="field" name="photos" type="file" accept="image/*" multiple required />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="list" defaultChecked /> List it for sale right away
        </label>
        <button className="btn btn-primary w-fit" disabled={busy}>
          {busy ? "Registering…" : "Register item"}
        </button>
        {status && <p role="status" className="text-sm text-[var(--ink-soft)] sm:col-span-2">{status}</p>}
      </form>
    </section>
  );
}

function Items({ me, onChange }: { me: Me; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!me.items.length) return <p className="text-[var(--ink-soft)]">No items yet. Register your first one above.</p>;
  return (
    <section className="grid gap-3" aria-labelledby="items-h">
      <h2 id="items-h" className="display text-3xl">Your items</h2>
      <ul className="grid gap-2">
        {me.items.map((i) => (
          <li key={i.id} className="sheet grid grid-cols-[56px_1fr_auto] items-center gap-3 p-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={i.photo} alt="" className="h-14 w-14 rounded object-cover" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{i.title}</p>
              <p className="text-sm text-[var(--ink-soft)]">
                {formatUsdc(i.price_units)} · {STATUS_LABEL[i.status] ?? i.status} · {i.marks} marks
                {i.asset && (
                  <>
                    {" · "}
                    <Link className="link" href={`/i/${i.asset}`}>record</Link>
                  </>
                )}
              </p>
            </div>
            {i.status !== "sold" && i.asset && (
              <button
                className="btn btn-ghost"
                disabled={busy === i.id}
                onClick={async () => {
                  setBusy(i.id);
                  try {
                    await api(`/api/items/${i.id}/${i.status === "listed" ? "delist" : "list"}`, { json: {} });
                    onChange();
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {busy === i.id ? "…" : i.status === "listed" ? "Delist" : "List"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Orders({ me, onChange }: { me: Me; onChange: () => void }) {
  if (!me.orders.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="orders-h">
      <h2 id="orders-h" className="display text-3xl">Sales</h2>
      <ul className="grid gap-2">
        {me.orders.map((o) => (
          <li key={o.id} className="sheet flex flex-wrap items-center justify-between gap-3 p-3">
            <span>
              <Link className="link" href={`/orders/${o.id}`}>Order {o.id.slice(0, 8)}</Link> · {formatUsdc(o.amountUsdc)} · {o.status}
            </span>
            {(o.status === "paid" || o.status === "shipped") && (
              <button
                className="btn btn-ghost"
                onClick={async () => {
                  await api(`/api/orders/${o.id}/advance`, { json: { status: o.status === "paid" ? "shipped" : "delivered" } });
                  onChange();
                }}
              >
                Mark {o.status === "paid" ? "shipped" : "delivered"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
