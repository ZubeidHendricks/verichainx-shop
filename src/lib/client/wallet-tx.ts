"use client";

import { VersionedTransaction, type Connection } from "@solana/web3.js";
import type { WalletContextState } from "@solana/wallet-adapter-react";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    method: init?.method ?? (init?.json !== undefined ? "POST" : "GET"),
    headers: init?.json !== undefined ? { "Content-Type": "application/json", ...init?.headers } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? body.message ?? `Request failed (${res.status})`, res.status);
  return body as T;
}

// The server returns a transaction already signed by the fee payer (and settlement key); the wallet adds
// the user's signature and submits it.
export async function signAndSend(wallet: WalletContextState, connection: Connection, base64: string) {
  const tx = VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  const sig = await wallet.sendTransaction(tx, connection, { skipPreflight: false, maxRetries: 3 });
  return sig;
}
