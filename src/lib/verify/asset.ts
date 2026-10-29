// Public verification of an asset (§13 GET /api/verify/:asset): owner, origin record recomputed,
// merchant, and on-chain history read from the memos on the asset's transactions.
import { PublicKey } from "@solana/web3.js";
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { parseMemo } from "../canonical";
import { cluster } from "../env";
import { getAssetInfo } from "../solana/assets";
import { connection } from "../solana/connection";
import { memosIn } from "../solana/memo";
import { isVerifiedSeller } from "../market/merchants";
import { verifyOrigin } from ".";

export type HistoryEvent = { sig: string; at: string | null; kind: string; detail: Record<string, unknown> | null; url: string };

export async function assetHistory(asset: string, limit = 20): Promise<HistoryEvent[]> {
  const sigs = await connection().getSignaturesForAddress(new PublicKey(asset), { limit }, "confirmed");
  const txs = await connection().getParsedTransactions(sigs.map((s) => s.signature), { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  return sigs.map((s, i) => {
    const tx = txs[i];
    const memo = tx ? memosIn(tx).map((m) => parseMemo(m)).find(Boolean) ?? null : null;
    const kind = s.err ? "failed" : memo ? `${memo.t}${memo.s ? `:${memo.s}` : ""}` : i === sigs.length - 1 ? "mint" : "update";
    return { sig: s.signature, at: s.blockTime ? new Date(s.blockTime * 1000).toISOString() : null, kind, detail: memo, url: cluster().explorerTx(s.signature) };
  });
}

export async function verifyAsset(asset: string) {
  try {
    new PublicKey(asset);
  } catch {
    return null;
  }
  const info = await getAssetInfo(asset, { fresh: true });
  if (!info) return null;
  const item = await db().query.items.findFirst({ where: eq(schema.items.originSig, info.attributes.origin_sig ?? "") });
  const merchant = item ? await db().query.merchants.findFirst({ where: eq(schema.merchants.id, item.merchantId) }) : undefined;
  const origin = await verifyOrigin(
    { origin_sig: info.attributes.origin_sig ?? null } as Parameters<typeof verifyOrigin>[0],
    info,
  );
  const history = await assetHistory(asset).catch(() => []);
  const ownerIsMerchant = merchant && info.owner === merchant.vaultWallet;
  return {
    asset: info.address,
    name: info.name,
    owner: info.owner,
    owner_label: ownerIsMerchant ? `${merchant.name} (merchant vault)` : "Private owner",
    listed: Boolean(info.transferDelegate),
    attributes: info.attributes,
    metadata_uri: info.uri,
    collection: info.collection,
    origin: { status: origin.status, summary: origin.summary, evidence: origin.evidence, record: origin.record },
    merchant: merchant
      ? { name: merchant.name, domain: merchant.domain, verified: isVerifiedSeller(merchant), since: merchant.createdAt.toISOString() }
      : null,
    item: item
      ? { id: item.id, title: item.title, description: item.description, category: item.category, photos: item.photos, status: item.status, price_units: item.priceUsdc.toString(), fingerprint: item.fingerprint }
      : null,
    history,
    explorer: cluster().name === "devnet" ? `https://explorer.solana.com/address/${asset}?cluster=devnet` : `https://solscan.io/token/${asset}`,
  };
}
