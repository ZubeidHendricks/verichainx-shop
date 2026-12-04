import type { Metadata } from "next";
import Link from "next/link";

import { supportEmail } from "@/lib/support";

export const metadata: Metadata = {
  title: "Support · HeyBuddy and VeriChainX",
  description: "Help with the HeyBuddy app: subscriptions, Shop together, store orders, card payments and refunds.",
};

const FAQ: [string, React.ReactNode][] = [
  [
    "How do I cancel or change HeyBuddy Plus?",
    <>
      Apple manages the subscription. On your iPhone open Settings, tap your name, then Subscriptions, and choose HeyBuddy Plus. Cancel at least 24 hours before it
      renews to avoid the next charge.
    </>,
  ],
  [
    "How do I get a refund for HeyBuddy Plus?",
    <>
      Apple handles subscription refunds. Request one at{" "}
      <a className="underline" href="https://reportaproblem.apple.com">reportaproblem.apple.com</a>.
    </>,
  ],
  [
    "I subscribed but the app is still locked.",
    <>On the subscription screen tap Restore Subscription, signed in with the same Apple ID you subscribed with.</>,
  ],
  [
    "A problem with an order from a store",
    <>
      Orders placed through a store&apos;s checkout are with that store. Contact the store from its order confirmation email; it handles delivery, returns and refunds.
    </>,
  ],
  [
    "A problem with a maker's item I paid for by card",
    <>
      Open the order link in your receipt email to see its status. The maker can refund you; if you can&apos;t reach them, contact us below with your order number.
    </>,
  ],
  [
    "Paying friends back after Shop together",
    <>
      Pay-back links open PayPal, Venmo, Cash App or another app you choose. HeyBuddy doesn&apos;t hold or move that money, so take any problems up in that app.
    </>,
  ],
  [
    "Delete my data or my Shop together account",
    <>
      See the <Link className="underline" href="/privacy">privacy policy</Link> for what we keep, then contact us below and we&apos;ll delete it within 30 days.
    </>,
  ],
];

export default function SupportPage() {
  const email = supportEmail();
  return (
    <article className="mx-auto grid max-w-3xl gap-8 px-4 py-12 leading-relaxed">
      <header className="grid gap-3">
        <p className="eyebrow">Support</p>
        <h1 className="display text-[clamp(2rem,5vw,3rem)]">How can we help?</h1>
        <p className="text-[var(--ink-soft)]">Help with the HeyBuddy app and VeriChainX.</p>
      </header>

      <section className="grid gap-5">
        {FAQ.map(([q, a]) => (
          <div key={q} className="grid gap-1">
            <h2 className="font-semibold">{q}</h2>
            <p className="text-[var(--ink-soft)]">{a}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-2 rounded-xl border border-[var(--rule)] p-5">
        <h2 className="display text-2xl">Contact us</h2>
        {email ? (
          <p>
            Email <a className="underline" href={`mailto:${email}`}>{email}</a>. Include your order number or the email you signed up with, and we&apos;ll reply within two
            working days.
          </p>
        ) : (
          <p className="text-[var(--ink-soft)]">Our support address is being set up.</p>
        )}
      </section>
    </article>
  );
}
