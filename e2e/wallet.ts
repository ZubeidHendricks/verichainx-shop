// A Wallet Standard wallet injected into the page; signing happens in the test process.
export function registerTestWallet({ name, address, publicKey }: { name: string; address: string; publicKey: number[] }) {
  const w = window as unknown as { __vcxSign: (b64: string) => Promise<string> };
  const toB64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const account = { address, publicKey: new Uint8Array(publicKey), chains: ["solana:devnet"], features: ["solana:signTransaction"] };
  let accounts: (typeof account)[] = [];
  const listeners: ((p: { accounts: typeof accounts }) => void)[] = [];
  const wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => {
          accounts = [account];
          listeners.forEach((l) => l({ accounts }));
          return { accounts };
        },
      },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => void (accounts = []) },
      "standard:events": { version: "1.0.0", on: (_: string, l: (typeof listeners)[number]) => (listeners.push(l), () => {}) },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: ["legacy", 0],
        signTransaction: async (...inputs: { transaction: Uint8Array }[]) =>
          Promise.all(inputs.map(async (i) => ({ signedTransaction: fromB64(await w.__vcxSign(toB64(i.transaction))) }))),
      },
    },
  };
  const register = ({ register }: { register: (w: unknown) => void }) => register(wallet);
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
}
