// Public verification of an asset (§13 GET /api/verify/:asset): owner, origin record recomputed,
// merchant, and on-chain history read from the memos on the asset's transactions.
import { PublicKey } from "@solana/web3.js";
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { canonicalJson, parseMemo, sha256Hex } from "../canonical";
import { anchoringKey, cluster } from "../env";
import { getAssetInfo } from "../solana/assets";
import { connection } from "../solana/connection";
import { memosIn, readRecord } from "../solana/memo";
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

// For a unit minted from a certified product: the certificate it points to, its anchored record
// recomputed, and the checks the certification agent ran.
async function certificateCheck(certificateId: string, unitRecord: Record<string, unknown> | null) {
  const cert = await db().query.certificates.findFirst({ where: eq(schema.certificates.id, certificateId) });
  if (!cert?.recordSig) return null;
  const [anchored, full] = await Promise.all([readRecord(cert.recordSig).catch(() => null), db().query.records.findFirst({ where: eq(schema.records.sig, cert.recordSig) })]);
  const memoOk = anchored?.record.t === "cert" && anchored.record.h === cert.recordHash && anchored.signer === anchoringKey().publicKey.toBase58();
  const hashOk = Boolean(full) && sha256Hex(canonicalJson(full!.payload)) === cert.recordHash;
  const linked = (unitRecord?.certificate as { record_hash?: string } | undefined)?.record_hash === cert.recordHash;
  return {
    id: cert.id,
    barcode: cert.barcode,
    gtin: cert.gtin,
    status: cert.status,
    verified: memoOk && hashOk && linked,
    evidence: [
      { id: "CERT", ok: memoOk, text: memoOk ? "Certificate anchored on Solana by VeriChainX" : "Certificate memo missing or doesn't match", source: cluster().explorerTx(cert.recordSig) },
      { id: "CERT_HASH", ok: hashOk, text: hashOk ? "Recomputed certificate hash matches" : "Certificate record missing or its hash differs" },
      { id: "LINK", ok: linked, text: linked ? "This NFT's origin record cites the certificate" : "This NFT's origin record doesn't cite the certificate" },
    ],
    checks: cert.evidence as { id: string; ok: boolean | null; text: string }[],
    checked_at: cert.checkedAt.toISOString(),
  };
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
  const certificate = item?.certificateId ? await certificateCheck(item.certificateId, origin.record).catch(() => null) : null;
  const ownerIsMerchant = merchant && info.owner === merchant.vaultWallet;
  const heldForOwner = !ownerIsMerchant && Boolean(await db().query.holders.findFirst({ where: eq(schema.holders.wallet, info.owner), columns: { id: true } }));
  return {
    asset: info.address,
    name: info.name,
    owner: info.owner,
    owner_label: ownerIsMerchant ? `${merchant.name} (merchant vault)` : heldForOwner ? "Registered buyer (held for them by VeriChainX)" : "Private owner",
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
    certificate,
    serial: item?.serial ?? null,
    history,
    explorer: cluster().name === "devnet" ? `https://explorer.solana.com/address/${asset}?cluster=devnet` : `https://solscan.io/token/${asset}`,
  };
}
