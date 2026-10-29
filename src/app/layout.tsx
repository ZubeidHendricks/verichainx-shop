import type { Metadata } from "next";
import { Big_Shoulders, Figtree, JetBrains_Mono } from "next/font/google";
import Link from "next/link";

import { WalletButton } from "@/components/WalletButton";
import "./globals.css";
import { Providers } from "./providers";

const display = Big_Shoulders({ variable: "--font-display", subsets: ["latin"], weight: ["600", "700", "800"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "VeriChainX",
  description: "Verified sellers and ownership that moves with payment, for AI shopping agents, on Solana.",
};

const cluster = process.env.SOLANA_CLUSTER ?? "devnet";
const clientRpc = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? (cluster === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable} h-full`}>
      <body className="min-h-full flex flex-col">
        <Providers rpc={clientRpc}>
          <header className="border-b border-[var(--rule)]">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
              <Link href="/" className="flex items-baseline gap-2" aria-label="VeriChainX home">
                <span className="display text-2xl">VeriChainX</span>
                {cluster === "devnet" && <span className="eyebrow !text-[0.6875rem] text-[var(--warn)]">devnet</span>}
              </Link>
              <nav className="flex items-center gap-1 sm:gap-4 text-sm">
                <Link href="/" className="hidden sm:inline link">Shop</Link>
                <Link href="/merchant" className="link">Sell</Link>
                <Link href="/partners" className="hidden sm:inline link">Shopify</Link>
                <WalletButton />
              </nav>
            </div>
          </header>
          <main className="flex-1">{children}</main>
          <footer className="border-t border-[var(--rule)]">
            <div className="mx-auto max-w-6xl px-4 py-6 text-sm text-[var(--ink-soft)] flex flex-wrap gap-x-6 gap-y-2 justify-between">
              <span>Payments in USDC settle with the ownership NFT in one Solana transaction.</span>
              <span className="mono">/.well-known/vcx-agent.json</span>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
