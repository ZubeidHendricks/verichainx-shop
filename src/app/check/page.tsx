import { ScamCheck } from "@/components/ScamCheck";

export const metadata = {
  title: "Marketplace scam check · VeriChainX",
  description: "Paste a Facebook Marketplace chat or add screenshots, and see the scam signs in it before you pay.",
};

export default function CheckPage() {
  return (
    <div className="mx-auto grid max-w-3xl gap-8 px-4 py-12">
      <div className="grid gap-4">
        <p className="eyebrow">Facebook Marketplace</p>
        <h1 className="display text-[clamp(2.2rem,6vw,3.6rem)]">Check a chat before you pay.</h1>
        <p className="text-lg text-[var(--ink-soft)]">
          Paste the messages or add screenshots of the listing, profile and chat. We look for the signs common to Marketplace scams, such as deposits,
          gift cards, codes sent to your phone and fake payment emails, and show you each one with the words that triggered it.
        </p>
      </div>
      <ScamCheck />
    </div>
  );
}
