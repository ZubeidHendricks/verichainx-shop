"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import bs58 from "bs58";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/client/wallet-tx";
import { formatUsdc } from "@/lib/money";
import { EmailSignIn } from "./EmailSignIn";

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
  orders: { id: string; status: string; payment: string; amountUsdc: string; asset: string; buyerWallet: string; createdAt: string }[];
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
      <CardPayments />
      {me.merchant.shopify_shop && <Certified />}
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
        Each item you register gets a certificate of ownership and an origin record built from its own marks. Shoppers&apos; agents find your offers,
        check them and buy; the certificate goes to the buyer with the sale. VeriChainX runs the blockchain side for you, so you don&apos;t need a
        crypto wallet.
      </p>
      <EmailSignIn as="seller" label="Email me a sign-in link" />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <Link className="link" href="/partners">
          I sell on Shopify
        </Link>
        <button className="link" onClick={signIn}>
          {wallet.publicKey ? "Sign in with this wallet instead" : "Sign in with a Solana wallet instead"}
        </button>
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
        <details className="text-sm sm:col-span-1" open={m.payout_wallet !== m.vault_wallet}>
          <summary className="cursor-pointer text-[var(--ink-soft)]">Crypto settings (optional)</summary>
          <label className="mt-2 grid gap-1">
            Your own USDC wallet for payouts
            <input className="field mono" value={payout} onChange={(e) => setPayout(e.target.value)} />
          </label>
        </details>
        <button className="btn btn-primary">Save</button>
        {saved && <p role="status" className="text-sm text-[var(--ink-soft)] sm:col-span-3">{saved}</p>}
      </form>
      <p className="text-sm text-[var(--ink-soft)]">
        {m.shopify_shop
          ? "Shoppers pay you through Shopify as usual. VeriChainX certifies your products and registers each one sold to its buyer, and pays every network fee. There's nothing crypto for you to set up."
          : m.payout_wallet === m.vault_wallet
            ? "VeriChainX holds your items and sales for you: agents pay in USDC, a digital dollar, and it's kept in your store account. Add a wallet of your own under crypto settings if you want payouts sent to it."
            : "Sales are paid in USDC to your own wallet. Your items stay in your store account until they sell, so agents can complete sales without your keys."}
      </p>
    </section>
  );
}

// Card payments: the maker connects a Stripe account; buyers' card payments go straight to it.
function CardPayments() {
  type Status = { configured: boolean; connected: boolean; charges_enabled: boolean; details_submitted?: boolean };
  const [st, setSt] = useState<Status | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    api<Status>("/api/merchants/stripe").then(setSt).catch(() => setSt(null));
  }, []);
  if (!st?.configured) return null;
  const connect = async () => {
    setNote("Opening Stripe…");
    try {
      const { url } = await api<{ url: string }>("/api/merchants/stripe", { json: {} });
      window.location.href = url;
    } catch (err) {
      setNote((err as Error).message);
    }
  };
  return (
    <section className="sheet grid gap-3 p-5" aria-labelledby="cards-h">
      <h2 id="cards-h" className="display text-2xl">Card payments</h2>
      {st.charges_enabled ? (
        <p className="text-[var(--ink-soft)]">
          Buyers can pay for your items by card. Stripe pays the price, less the VeriChainX fee, into your Stripe account, and the
          item&apos;s ownership record moves to the buyer when the payment clears.
        </p>
      ) : (
        <>
          <p className="text-[var(--ink-soft)]">
            {st.connected
              ? "Stripe needs a few more details before buyers can pay you by card."
              : "Let buyers pay by card. Connect a Stripe account and card payments go straight to it, less the VeriChainX fee. USDC payments keep working as they do now."}
          </p>
          <button className="btn btn-primary w-fit" onClick={connect}>
            {st.connected ? "Finish setting up Stripe" : "Connect Stripe"}
          </button>
        </>
      )}
      {note && <p role="status" className="text-sm text-[var(--ink-soft)]">{note}</p>}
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
              <Link className="link" href={`/orders/${o.id}`}>Order {o.id.slice(0, 8)}</Link> · {o.payment === "card" ? `$${formatUsdc(o.amountUsdc)} by card` : formatUsdc(o.amountUsdc)} · {o.status}
            </span>
            <span className="flex flex-wrap gap-2">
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
              {o.payment === "card" && o.status !== "refunded" && <RefundButton order={o} onDone={onChange} />}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Refunding a card sale: the buyer's money back (from the maker's Stripe balance) and the ownership
// record back to the maker. After shipping, only once the item is back.
function RefundButton({ order, onDone }: { order: Me["orders"][number]; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [returned, setReturned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const shipped = order.status !== "paid";
  if (!asking) {
    return (
      <button className="btn btn-ghost" onClick={() => setAsking(true)}>
        Refund
      </button>
    );
  }
  return (
    <div className="grid w-full gap-2 rounded-md bg-[var(--vellum)] p-3 text-sm">
      <p>
        Refund ${formatUsdc(order.amountUsdc)} to the buyer&apos;s card? It comes out of your Stripe balance, and the item&apos;s ownership record comes
        back to you, unlisted. This can&apos;t be undone.
      </p>
      {shipped && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={returned} onChange={(e) => setReturned(e.target.checked)} />
          The item is back with me
        </label>
      )}
      <div className="flex gap-2">
        <button
          className="btn btn-primary"
          disabled={busy || (shipped && !returned)}
          onClick={async () => {
            setBusy(true);
            setNote(null);
            try {
              const r = await api<{ returned: boolean; problem?: string }>(`/api/orders/${order.id}/refund`, { json: { returned } });
              setNote(r.returned ? "Refunded. The ownership record is back with you." : `Refunded, but the record didn't come back yet: ${r.problem}`);
              onDone();
            } catch (err) {
              setNote((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Refunding…" : "Refund in full"}
        </button>
        <button className="btn btn-ghost" onClick={() => setAsking(false)} disabled={busy}>
          Cancel
        </button>
      </div>
      {note && <p role="status">{note}</p>}
    </div>
  );
}

type Cert = { id: string; title: string; variant: string | null; barcode: string | null; status: string; reasons: string[]; photo: string | null; units_minted: number; checked_at: string };

// The certification agent's verdicts on the member's Shopify catalog. Certified variants get a new
// ownership NFT for every unit sold; the rest say what to fix.
function Certified() {
  const [certs, setCerts] = useState<Cert[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    api<{ certificates: Cert[] }>("/api/shopify/certificates").then((r) => setCerts(r.certificates)).catch((e) => setNote((e as Error).message));
  }, []);

  async function run() {
    setBusy(true);
    setNote(null);
    try {
      const r = await api<{ certified: number; not_eligible: number; unchanged: number; skipped: number; certificates: Cert[] }>("/api/shopify/certificates", { json: {} });
      setCerts(r.certificates);
      setNote(`${r.certified} certified, ${r.not_eligible} need changes, ${r.unchanged} unchanged${r.skipped ? `, ${r.skipped} couldn't be checked (try again)` : ""}.`);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ok = certs?.filter((c) => c.status === "certified").length ?? 0;
  return (
    <section className="grid gap-3" aria-labelledby="certified-h">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="certified-h" className="display text-3xl">Certified products</h2>
          <p className="text-[var(--ink-soft)]">
            Our agent checks every product in your store: a GS1 barcode, photos, no replica wording, and the store checks. Each sale of a certified product registers it to the buyer with an ownership NFT that we hold for them. You don&apos;t mint anything or need a wallet.
          </p>
        </div>
        <button className="btn btn-ghost" disabled={busy} onClick={run}>
          {busy ? "Checking your catalog…" : "Check my catalog now"}
        </button>
      </div>
      {note && <p className="text-sm text-[var(--ink-soft)]">{note}</p>}
      {certs === null ? (
        <p className="text-[var(--ink-soft)]">Loading…</p>
      ) : !certs.length ? (
        <p className="text-[var(--ink-soft)]">Nothing checked yet. The agent runs when you connect your store and whenever a product changes, or run it now.</p>
      ) : (
        <>
          <p className="text-sm">
            {ok} of {certs.length} variants certified
          </p>
          <ul className="grid gap-2">
            {certs.map((c) => (
              <li key={c.id} className="sheet grid grid-cols-[56px_1fr] items-center gap-3 p-2.5">
                {c.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.photo} alt="" className="h-14 w-14 rounded object-cover" />
                ) : (
                  <span className="h-14 w-14 rounded bg-[var(--vellum)]" />
                )}
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {c.title}
                    {c.variant && <span className="font-normal text-[var(--ink-soft)]"> · {c.variant}</span>}
                  </p>
                  <p className="text-sm">
                    <span style={{ color: c.status === "certified" ? "var(--pass)" : "var(--fail)" }}>{c.status === "certified" ? "Certified" : "Not eligible"}</span>
                    <span className="mono text-[var(--ink-soft)]"> · {c.barcode ? `barcode ${c.barcode}` : "no barcode"}</span>
                    {c.status === "certified" && <span className="text-[var(--ink-soft)]"> · {c.units_minted} NFT{c.units_minted === 1 ? "" : "s"} minted</span>}
                  </p>
                  {c.status !== "certified" && <p className="text-sm text-[var(--ink-soft)]">To certify: {c.reasons.join("; ")}.</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
