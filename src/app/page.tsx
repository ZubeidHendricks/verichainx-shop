import { ShopAgent } from "@/components/ShopAgent";
import { Hallmark } from "@/components/Hallmark";

export default function Home() {
  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:py-14">
      <section className="grid items-center gap-8 sm:grid-cols-[1fr_auto]">
        <div className="grid gap-4">
          <h1 className="display text-[clamp(2.75rem,8vw,5.5rem)]">
            Buy from the maker,
            <br />
            not the copy.
          </h1>
          <p className="max-w-xl text-lg text-[var(--ink-soft)]">
            Your agent asks sellers&apos; agents for signed offers, checks on Solana that each seller really holds the item&apos;s
            ownership NFT, and matches the item against the marks its maker registered. You pay in USDC and the NFT comes to your
            wallet in the same transaction.
          </p>
        </div>
        <div className="hidden sm:block" aria-hidden>
          <Hallmark id="hero" mark="recommended" ring={["seller verified", "nft held", "origin anchored", "marks match"]} size={200} />
        </div>
      </section>
      <ShopAgent />
    </div>
  );
}
