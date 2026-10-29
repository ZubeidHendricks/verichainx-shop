// Network settings from SOLANA_APP_PLAN.md §7.7 and the CAIP-2 ids in §10.
export type Cluster = "devnet" | "mainnet";

export const CLUSTERS = {
  devnet: {
    caip2: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
    publicRpc: "https://api.devnet.solana.com",
    heliusRpc: (key: string) => `https://devnet.helius-rpc.com/?api-key=${key}`,
    // Devnet USDC is the test mint we create (USDC_MINT), or Circle's devnet mint.
    usdcMint: undefined as string | undefined,
    explorerTx: (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
  },
  mainnet: {
    caip2: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    publicRpc: "https://api.mainnet-beta.solana.com",
    heliusRpc: (key: string) => `https://mainnet.helius-rpc.com/?api-key=${key}`,
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as string | undefined,
    explorerTx: (sig: string) => `https://solscan.io/tx/${sig}`,
  },
} as const;

export const USDC_DECIMALS = 6;
