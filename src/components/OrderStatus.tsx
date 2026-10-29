"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "@/lib/client/wallet-tx";
import { formatUsdc } from "@/lib/money";

type Order = {
  id: string;
  status: "pending" | "paid" | "shipped" | "delivered" | "failed";
  buyerWallet: string;
  sellerWallet: string;
  asset: string;
  amountUsdc: string;
  feeUsdc: string;
  txSig: string | null;
  events: { s: string; at: string; sig?: string; note?: string; url: string | null }[];
  item: { title: string; photo: string; asset: string } | null;
  explorer: string | null;
};

const STEPS = ["pending", "paid", "shipped", "delivered"] as const;
const STEP_LABEL = { pending: "Waiting for the transaction", paid: "Paid · NFT in your wallet", shipped: "Shipped", delivered: "Delivered" };

export function OrderStatus({ id }: { id: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    let delay = 2000;
    const poll = async () => {
      try {
        const o = await api<Order>(`/api/orders/${id}`);
        if (stop) return;
        setOrder(o);
        if (o.status === "pending") setTimeout(poll, delay);
        else if (o.status === "paid" || o.status === "shipped") setTimeout(poll, 15000);
      } catch (err) {
        if (!stop) setError((err as Error).message);
      }
      delay = Math.min(delay * 1.3, 6000);
    };
    poll();
    return () => {
      stop = true;
    };
  }, [id]);

  if (error) return <p role="alert" className="text-[var(--fail)]">{error}</p>;
  if (!order) return <p className="text-[var(--ink-soft)]">Loading the order…</p>;

  const reached = STEPS.indexOf(order.status as (typeof STEPS)[number]);
  const sigFor = (s: string) => order.events.find((e) => e.s === s);
  return (
    <div className="grid gap-8 sm:grid-cols-[240px_1fr]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {order.item && <img src={order.item.photo} alt="" className="aspect-square w-full rounded-[var(--radius)] object-cover" />}
      <div className="grid content-start gap-5">
        <div>
          <p className="eyebrow">Order {order.id.slice(0, 8)}</p>
          <h1 className="display mt-1 text-5xl">{order.item?.title ?? "Order"}</h1>
          <p className="mt-2 text-[var(--ink-soft)]">
            {formatUsdc(order.amountUsdc)} USDC · of which {formatUsdc(order.feeUsdc)} network fee
          </p>
        </div>

        {order.status === "failed" ? (
          <p className="sheet p-4 text-[var(--fail)]">The transaction did not settle. Nothing moved: no USDC was taken and the NFT stayed with the seller.</p>
        ) : (
          <ol className="grid gap-3" aria-live="polite">
            {STEPS.map((s, i) => {
              const done = i <= reached;
              const ev = sigFor(s);
              return (
                <li key={s} className="flex items-start gap-3">
                  <span
                    aria-hidden
                    className="mt-1 grid h-5 w-5 place-items-center rounded-full border-2 text-[0.625rem]"
                    style={{ borderColor: done ? "var(--pass)" : "var(--rule)", background: done ? "var(--pass)" : "transparent", color: "var(--sheet)" }}
                  >
                    {done ? "✓" : ""}
                  </span>
                  <div>
                    <p className={done ? "font-semibold" : "text-[var(--muted)]"}>
                      {STEP_LABEL[s]}
                      {s === "pending" && order.status === "pending" ? "…" : ""}
                    </p>
                    {ev?.sig && ev.url && (
                      <a className="mono link text-[var(--ink-soft)]" href={ev.url} target="_blank" rel="noreferrer">
                        {ev.sig.slice(0, 10)}… ↗
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {order.status !== "pending" && order.status !== "failed" && (
          <p>
            The ownership NFT is in your wallet.{" "}
            <Link className="link" href={`/i/${order.asset}`}>
              See the item record
            </Link>
            {order.explorer && (
              <>
                {" · "}
                <a className="link" href={order.explorer} target="_blank" rel="noreferrer">
                  the settlement transaction ↗
                </a>
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
