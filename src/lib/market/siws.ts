// Sign-In With Solana for merchants (§11.4): a plain-text message with a single-use nonce, signed in
// the wallet and verified server-side.
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";

import { appUrl, cluster } from "../env";
import { consumeNonce, issueNonce } from "../session";

export function siwsMessage(address: string, nonce: string, issuedAt: Date) {
  const host = new URL(appUrl("/")).host;
  return [
    `${host} wants you to sign in with your Solana account:`,
    address,
    "",
    "Sign in to VeriChainX as a merchant.",
    "",
    `URI: ${appUrl("/")}`,
    "Version: 1",
    `Chain ID: ${cluster().name}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${new Date(issuedAt.getTime() + 600_000).toISOString()}`,
  ].join("\n");
}

export async function startSignIn(address: string) {
  new PublicKey(address);
  const issuedAt = new Date();
  const nonce = await issueNonce("siws", { address, issuedAt: issuedAt.toISOString() });
  return { nonce, message: siwsMessage(address, nonce, issuedAt) };
}

export async function finishSignIn(input: { address: string; nonce: string; signature: string }) {
  const row = await consumeNonce(input.nonce, "siws");
  if (!row) throw new Error("Sign-in expired or already used. Try again.");
  const data = row.data as { address: string; issuedAt: string };
  if (data.address !== input.address) throw new Error("Address does not match the sign-in request");
  const message = siwsMessage(data.address, input.nonce, new Date(data.issuedAt));
  let ok = false;
  try {
    ok = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(input.signature), new PublicKey(input.address).toBytes());
  } catch {}
  if (!ok) throw new Error("Signature does not match");
  return input.address;
}
