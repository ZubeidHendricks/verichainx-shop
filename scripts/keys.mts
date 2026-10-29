// Generates the service keys from SOLANA_APP_PLAN.md §7.5, plus the vault encryption key and session
// secret, into .env.local.
// Existing keys are never overwritten. Devnet only; mainnet keys live in KMS.
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const ENV_FILE = ".env.local";
const current = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
const has = (name: string) => new RegExp(`^${name}=.+`, "m").test(current);

const added: string[] = [];
for (const name of ["FEE_PAYER_SECRET", "SETTLEMENT_SECRET", "ANCHORING_SECRET", "TREASURY_SECRET"]) {
  if (has(name)) continue;
  const kp = Keypair.generate();
  added.push(`${name}=${bs58.encode(kp.secretKey)}`);
  if (name === "TREASURY_SECRET" && !has("TREASURY_PUBKEY")) {
    added.push(`TREASURY_PUBKEY=${kp.publicKey.toBase58()}`);
  }
}

for (const name of ["VAULT_ENCRYPTION_KEY", "SESSION_SECRET"]) {
  if (!has(name)) added.push(`${name}=${randomBytes(32).toString("hex")}`);
}

if (added.length) {
  const sep = current && !current.endsWith("\n") ? "\n" : "";
  writeFileSync(ENV_FILE, `${current}${sep}${added.join("\n")}\n`, { mode: 0o600 });
}

const env = Object.fromEntries(
  readFileSync(ENV_FILE, "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
for (const name of ["FEE_PAYER", "SETTLEMENT", "ANCHORING", "TREASURY"]) {
  const secret = env[`${name}_SECRET`];
  if (secret) console.log(name.padEnd(11), Keypair.fromSecretKey(bs58.decode(secret)).publicKey.toBase58());
}
console.log(added.length ? `\nWrote ${added.length} new entries to ${ENV_FILE}` : "\nAll keys already present");
