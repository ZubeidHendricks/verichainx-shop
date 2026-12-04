import type { Metadata } from "next";
import { Big_Shoulders, Bricolage_Grotesque, Figtree, JetBrains_Mono } from "next/font/google";
import Link from "next/link";

import { WalletButton } from "@/components/WalletButton";
import "./globals.css";
import { Providers } from "./providers";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"], weight: ["500", "700", "800"] });
const numeral = Big_Shoulders({ variable: "--font-numeral", subsets: ["latin"], weight: ["700", "800"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "VeriChainX",
  description: "Trust infrastructure for agentic commerce: every seller checked before an AI agent buys.",
};

const cluster = process.env.SOLANA_CLUSTER ?? "devnet";
const clientRpc = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? (cluster === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${numeral.variable} ${body.variable} ${mono.variable} h-full`}>
      <body className="min-h-full flex flex-col">
        <Providers rpc={clientRpc}>
          <header className="sticky top-0 z-30 border-b border-[var(--rule)] bg-[color-mix(in_srgb,var(--vellum)_85%,transparent)] backdrop-blur">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2.5">
              <Link href="/" className="flex items-center gap-2" aria-label="VeriChainX home">
                <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
                  <circle cx="13" cy="13" r="11.5" fill="none" stroke="var(--brass)" strokeWidth="1.5" strokeDasharray="2 2.2" />
                  <circle cx="13" cy="13" r="8" fill="var(--ink)" />
                  <path d="M9.6 13.2l2.3 2.3 4.6-4.9" fill="none" stroke="var(--sheet)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="display text-xl">VeriChainX</span>
                {cluster === "devnet" && <span className="eyebrow rounded-full bg-[var(--brass-soft)] px-2 py-0.5 !text-[0.625rem] !text-[var(--brass)]">devnet</span>}
              </Link>
              <nav className="flex items-center gap-2.5 whitespace-nowrap text-sm sm:gap-5">
                <Link href="/" className="hidden sm:inline">Shop</Link>
                <Link href="/check">
                  <span className="sm:hidden">Check</span>
                  <span className="hidden sm:inline">Scam check</span>
                </Link>
                <Link href="/developers" className="hidden sm:inline">Developers</Link>
                <Link href="/mine">My items</Link>
                <Link href="/merchant">Sell</Link>
                <Link href="/partners" className="hidden md:inline">Shopify</Link>
                <WalletButton />
              </nav>
            </div>
          </header>
          <main className="flex-1">{children}</main>
          <footer className="border-t border-[var(--rule)]">
            <div className="mx-auto max-w-6xl px-4 py-6 text-sm text-[var(--ink-soft)] flex flex-wrap gap-x-6 gap-y-2 justify-between">
              <span>Payments in USDC settle with the ownership NFT in one Solana transaction.</span>
              <span className="flex gap-4">
                <Link href="/support">Support</Link>
                <Link href="/privacy">Privacy</Link>
                <span className="mono">/.well-known/vcx-agent.json</span>
              </span>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
