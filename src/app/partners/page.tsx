import { Suspense } from "react";

export const metadata = { title: "Shopify partners · VeriChainX" };

async function ErrorNote({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return error ? <p role="alert" className="sheet p-4 text-[var(--fail)]">Install failed: {error}</p> : null;
}

export default function PartnersPage({ searchParams }: PageProps<"/partners">) {
  return (
    <div className="mx-auto grid max-w-3xl gap-8 px-4 py-10">
      <div className="grid gap-4">
        <p className="eyebrow">For Shopify stores</p>
        <h1 className="display text-[clamp(2.5rem,7vw,4.5rem)]">Every order ships with proof it&apos;s yours.</h1>
        <p className="text-lg text-[var(--ink-soft)]">
          Install the app and your store becomes a verified seller to shopping agents. Register products from their Shopify photos. When an order is
          paid, the buyer gets a one-time code to claim the item&apos;s ownership NFT into their own wallet.
        </p>
      </div>
      <Suspense>
        <ErrorNote searchParams={searchParams as Promise<{ error?: string }>} />
      </Suspense>
      <form action="/shopify/install" method="get" className="sheet grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="grid gap-1 text-sm">
          Your store
          <input className="field" name="shop" placeholder="your-store.myshopify.com" pattern="[a-z0-9][a-z0-9\-]*\.myshopify\.com" required />
        </label>
        <button className="btn btn-primary">Install the app</button>
      </form>
      <dl className="grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="font-semibold">Read-only access</dt>
          <dd className="text-[var(--ink-soft)]">Products and orders only. We never change your store.</dd>
        </div>
        <div>
          <dt className="font-semibold">Claims by email</dt>
          <dd className="text-[var(--ink-soft)]">Buyers claim with a code sent to the order email, once, within 30 days.</dd>
        </div>
        <div>
          <dt className="font-semibold">Same checks as agents</dt>
          <dd className="text-[var(--ink-soft)]">Resales of your items carry your origin record wherever they go.</dd>
        </div>
      </dl>
    </div>
  );
}
