import { Connection } from "@solana/web3.js";

import { rpcUrl } from "../env";

const g = globalThis as unknown as { __vcxConn?: Connection };

export function connection() {
  g.__vcxConn ??= new Connection(rpcUrl(), "confirmed");
  return g.__vcxConn;
}
