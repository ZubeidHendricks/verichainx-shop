import type { Metadata } from "next";
import Link from "next/link";

import { supportEmail } from "@/lib/support";

export const metadata: Metadata = {
  title: "Privacy policy · HeyBuddy and VeriChainX",
  description: "What the HeyBuddy app and VeriChainX collect, why, who it is shared with, and how to have it deleted.",
};

const UPDATED = "4 December 2026";

// Keep this page in step with what the apps actually send and store. It is linked from the HeyBuddy
// paywall and from the App Store listing.
export default function PrivacyPage() {
  const email = supportEmail();
  return (
    <article className="mx-auto grid max-w-3xl gap-8 px-4 py-12 leading-relaxed">
      <header className="grid gap-3">
        <p className="eyebrow">Privacy policy</p>
        <h1 className="display text-[clamp(2rem,5vw,3rem)]">What we collect, and what we don&apos;t</h1>
        <p className="text-[var(--ink-soft)]">Last updated {UPDATED}. This policy covers the HeyBuddy iPhone app and the VeriChainX website (verichainx-shop.vercel.app).</p>
      </header>

      <Section title="The short version">
        <ul className="list-disc grid gap-2 pl-5">
          <li>We collect only what each feature needs to work. We don&apos;t sell your data, and there is no advertising or ad tracking in HeyBuddy.</li>
          <li>Scam check reads the text and screenshots you give it and keeps none of them.</li>
          <li>Apple handles your HeyBuddy Plus subscription. We never see your card or Apple ID.</li>
          <li>You can ask us to delete your data at any time.</li>
        </ul>
      </Section>

      <Section title="What we collect, by feature">
        <Item name="AI shopping">
          What you ask for (for example &ldquo;running shoes under $80&rdquo;) is sent to our server and to an AI model provider to find and check products. We keep a usage
          record (the model used and how many tokens) to manage costs, not your request text tied to you.
        </Item>
        <Item name="Scam check">
          The messages you paste and any screenshots you add are sent to our server and to an AI model provider to read them and look for scam signs. They are processed
          to give you the result and are not stored.
        </Item>
        <Item name="Shop together">
          To start or join a party you create an account with your email, a password and a display name. We store your account, the parties you are in, the shared cart
          and votes, so everyone in the party sees the same thing. Chat messages are passed live to the people in the party and are not saved. The other people in a party
          see your display name, your cart items and your messages.
        </Item>
        <Item name="Paying friends back">
          The PayPal, Venmo, Cash App or other handles you enter to be paid back are kept on your phone and shared only with the people in the party you choose to show them
          to. We don&apos;t move that money: the payment happens in the app you pick.
        </Item>
        <Item name="Buying from a store">
          Store checkout opens the store&apos;s own Shopify checkout. The store collects your name, address and payment details under its own privacy policy. We never see
          your card.
        </Item>
        <Item name="Buying a maker&apos;s item by card">
          Card payments are processed by Stripe, which receives your card details and email under its own privacy policy. We receive the payment outcome and your email
          for the receipt and order updates. We store only a one-way hash of your email, used to link the item&apos;s ownership record to you so you can see it under My
          items.
        </Item>
        <Item name="Selling on VeriChainX">
          If you sell, we keep your shop details, your listings and, if you take card payments, the Stripe account they are paid out to. If you sign in by email, we keep
          only a hash of the address. Solana wallet addresses and transactions are public on the blockchain by design.
        </Item>
        <Item name="HeyBuddy Plus">
          Apple processes the subscription. The app asks Apple whether you have an active subscription; we don&apos;t receive your payment details.
        </Item>
        <Item name="Technical data">
          Our hosting providers keep standard server logs (such as IP address, time and the page or API called) for security and to fix problems, for a limited period.
        </Item>
      </Section>

      <Section title="Who we share it with">
        <p>Only the services that run the features above, each for that purpose alone:</p>
        <ul className="list-disc grid gap-2 pl-5">
          <li>AI model providers, reached through Vercel AI Gateway, Groq or Meta, to answer shopping requests and read scam checks. They process the request to return a result.</li>
          <li>Vercel and DigitalOcean, which host our servers and databases.</li>
          <li>Stripe, for card payments; Shopify stores, when you check out with them; Apple, for subscriptions.</li>
          <li>Resend, to send receipts and sign-in emails.</li>
          <li>Anyone, if the law requires it.</li>
        </ul>
      </Section>

      <Section title="How long we keep it">
        <p>
          Scam check content isn&apos;t kept. Shop together accounts and parties are kept until you delete them or ask us to. Order and payment records are kept as
          long as the law requires for accounting and to handle refunds and disputes.
        </p>
      </Section>

      <Section title="Your choices and rights">
        <p>
          You can ask for a copy of your data, ask us to correct it, or ask us to delete it, including your Shop together account. Depending on where you live (for example
          the EU, UK, South Africa under POPIA, or California) you may have further rights, and you can complain to your local data protection authority.
        </p>
        <p>
          {email ? (
            <>
              Email <a className="underline" href={`mailto:${email}`}>{email}</a> from the address you used and we&apos;ll respond within 30 days.
            </>
          ) : (
            <>Use the contact details on our <Link className="underline" href="/support">support page</Link> and we&apos;ll respond within 30 days.</>
          )}
        </p>
      </Section>

      <Section title="Children">
        <p>HeyBuddy and VeriChainX are not intended for children under 13, and we don&apos;t knowingly collect their data.</p>
      </Section>

      <Section title="Changes">
        <p>If this policy changes, we&apos;ll update the date above. Significant changes will also be shown in the app.</p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <h2 className="display text-2xl">{title}</h2>
      {children}
    </section>
  );
}

function Item({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <h3 className="font-semibold">{name}</h3>
      <p className="text-[var(--ink-soft)]">{children}</p>
    </div>
  );
}
