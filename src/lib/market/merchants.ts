import { Keypair } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import nacl from "tweetnacl";

import { db, schema } from "@/db";
import { decryptSecret, encryptSecret, randomToken } from "../crypto";
import { createHash } from "node:crypto";
import { env } from "../env";

export type Merchant = typeof schema.merchants.$inferSelect;

export async function createMerchant(input: {
  name: string;
  domain?: string | null;
  payoutWallet?: string | null;
  ownerWallet?: string | null;
  ownerEmailHash?: string | null;
  categories?: string[];
  shopifyShop?: string | null;
  domainVerified?: boolean;
}): Promise<Merchant> {
  const vault = Keypair.generate();
  const agent = nacl.sign.keyPair();
  const [m] = await db()
    .insert(schema.merchants)
    .values({
      name: input.name,
      domain: input.domain?.toLowerCase() ?? null,
      domainToken: randomToken(16),
      domainVerifiedAt: input.domainVerified ? new Date() : null,
      payoutWallet: input.payoutWallet ?? null,
      ownerWallet: input.ownerWallet ?? null,
      ownerEmailHash: input.ownerEmailHash ?? null,
      vaultWallet: vault.publicKey.toBase58(),
      vaultSecretEnc: encryptSecret(vault.secretKey),
      agentPubkey: Keypair.fromSecretKey(agent.secretKey).publicKey.toBase58(),
      agentSecretEnc: encryptSecret(agent.secretKey),
      categories: input.categories ?? [],
      shopifyShop: input.shopifyShop ?? null,
    })
    .returning();
  return m;
}

export const vaultKeypair = (m: Merchant) => Keypair.fromSecretKey(decryptSecret(m.vaultSecretEnc));

export function agentSecret(m: Merchant) {
  if (!m.agentSecretEnc) throw new Error(`merchant ${m.id} hosts its own agent`);
  return decryptSecret(m.agentSecretEnc);
}

export const payoutWallet = (m: Merchant) => m.payoutWallet ?? m.vaultWallet;

export const isVerifiedSeller = (m: Merchant) => Boolean(m.domainVerifiedAt);

export async function getMerchant(id: string) {
  return db().query.merchants.findFirst({ where: eq(schema.merchants.id, id) });
}

export async function merchantByAgentKey(pubkey: string) {
  return db().query.merchants.findFirst({ where: eq(schema.merchants.agentPubkey, pubkey) });
}

// Signs resale offers from wallets that aren't merchants. Derived from SESSION_SECRET so it is stable.
export function serviceAgentKey() {
  const seed = createHash("sha256").update(`vcx-service-agent:${env().SESSION_SECRET}`).digest();
  return nacl.sign.keyPair.fromSeed(seed);
}

export const serviceAgentPubkey = () => Keypair.fromSecretKey(serviceAgentKey().secretKey).publicKey.toBase58();
