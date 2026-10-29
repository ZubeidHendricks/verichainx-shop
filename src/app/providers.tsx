"use client";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";

// Wallets that implement the Wallet Standard (Phantom, Solflare, Backpack) register themselves.
export function Providers({ rpc, children }: { rpc: string; children: React.ReactNode }) {
  return (
    <ConnectionProvider endpoint={rpc} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
