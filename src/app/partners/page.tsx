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
          Install the app and your store becomes a verified seller to shopping agents. Our agent checks every product in your catalog and certifies
          the ones that pass. Each paid order of a certified product registers the item to its buyer with a new ownership NFT. Neither you nor your
          customers need a crypto wallet: VeriChainX mints the NFTs, holds them for buyers under their order email, and pays every network fee.
          Shoppers see their items by signing in with that email.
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
          <dt className="font-semibold">No wallets needed</dt>
          <dd className="text-[var(--ink-soft)]">Buyers own their items through their order email. VeriChainX pays every fee.</dd>
        </div>
        <div>
          <dt className="font-semibold">Same checks as agents</dt>
          <dd className="text-[var(--ink-soft)]">Resales of your items carry your origin record wherever they go.</dd>
        </div>
      </dl>
      <section className="grid gap-3" aria-labelledby="certify-h">
        <h2 id="certify-h" className="display text-2xl">What a product needs to be certified</h2>
        <ul className="grid list-disc gap-1.5 pl-5 text-[var(--ink-soft)]">
          <li>A GS1 barcode (UPC, EAN or GTIN) on every variant, used by that variant only. In-store codes don&apos;t count.</li>
          <li>At least one product photo and a price.</li>
          <li>No replica wording, and no widely copied brand unless it&apos;s your own store.</li>
          <li>A store that passes the same checks shoppers&apos; agents run, with no signs of dropshipping.</li>
        </ul>
        <p className="text-[var(--ink-soft)]">
          The agent runs when you install and whenever a product changes. Your dashboard shows each product&apos;s result and what to fix.
        </p>
      </section>
    </div>
  );
}
