// Verification model (§9). Each check returns evidence with a source id; recommend() applies the
// guardrail in code, so a model can rank offers but never upgrade one that fails a hard check.
import { PublicKey } from "@solana/web3.js";
import { and, count, eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { comparePhotos, type PhotoCheck } from "../ai/compare";
import { verifySolanaEnvelope, parseAccount, type Envelope, type OfferBody } from "../agent/envelope";
import { anchoringKey, cluster, settlementKey } from "../env";
import { toUsdc } from "../money";
import { getAssetInfo, type AssetInfo } from "../solana/assets";
import { connection } from "../solana/connection";
import { readRecord } from "../solana/memo";
import { canonicalJson, sha256Hex } from "../canonical";
import { merchantByAgentKey, payoutWallet, serviceAgentPubkey, type Merchant } from "../market/merchants";

export type Evidence = { id: string; check: string; ok: boolean | null; text: string; source?: string };

export type CheckResult = { status: "pass" | "fail" | "neutral"; summary: string; evidence: Evidence[] };

export type Recommendation = "recommended" | "caution" | "avoid" | "excluded";

export type Verification = {
  offer_id: string;
  recommendation: Recommendation;
  product_score: number;
  seller_risk: number;
  verified_seller: boolean;
  checks: {
    seller: CheckResult;
    ownership: CheckResult;
    origin: CheckResult;
    photos: CheckResult & { detail?: PhotoCheck };
    listing: CheckResult;
    risk: CheckResult & { score: number };
  };
  evidence: Evidence[];
  reasons: string[];
};

const explorerTx = (sig: string) => cluster().explorerTx(sig);
const explorerAddr = (a: string) =>
  cluster().name === "devnet" ? `https://explorer.solana.com/address/${a}?cluster=devnet` : `https://solscan.io/account/${a}`;

export type SellerCheck = CheckResult & { merchant: Merchant | null; resale: boolean };

// Seller identity: valid signature from a registered agent key, verified domain, payout wallet match.
export async function verifySeller(envelope: Envelope<OfferBody>): Promise<SellerCheck> {
  const ev: Evidence[] = [];
  const sig = verifySolanaEnvelope(envelope);
  ev.push({ id: "SIG", check: "seller", ok: sig.ok, text: sig.ok ? "Offer signature is valid" : `Offer signature check failed: ${sig.reason}` });
  if (!sig.ok) return { status: "fail", summary: `Signature ${sig.reason}`, evidence: ev, merchant: null, resale: false };

  if (sig.signer === serviceAgentPubkey() && envelope.body.kind === "resale") {
    ev.push({ id: "RESALE", check: "seller", ok: true, text: "Resale listed through VeriChainX by the NFT's current owner", source: explorerAddr(envelope.body.seller.wallet) });
    return { status: "pass", summary: "Resale by the current owner", evidence: ev, merchant: null, resale: true };
  }
  const merchant = (await merchantByAgentKey(sig.signer!)) ?? null;
  if (!merchant) {
    ev.push({ id: "REG", check: "seller", ok: false, text: "Agent key is not in the merchant registry" });
    return { status: "fail", summary: "Unknown seller agent", evidence: ev, merchant: null, resale: false };
  }
  const domainOk = Boolean(merchant.domainVerifiedAt && merchant.domain);
  ev.push({
    id: "DOMAIN",
    check: "seller",
    ok: domainOk,
    text: domainOk ? `Domain ${merchant.domain} verified ${merchant.domainVerifiedAt!.toISOString().slice(0, 10)}` : "Store domain not verified",
  });
  const payoutOk = envelope.body.seller.wallet === payoutWallet(merchant);
  ev.push({ id: "PAYOUT", check: "seller", ok: payoutOk, text: payoutOk ? "Payout wallet matches the registry" : "Payout wallet differs from the registry", source: explorerAddr(envelope.body.seller.wallet) });
  const ok = domainOk && payoutOk;
  return { status: ok ? "pass" : "fail", summary: ok ? `Verified seller: ${merchant.domain}` : "Seller identity not verified", evidence: ev, merchant, resale: false };
}

// Ownership: the NFT is held by this seller and the settlement key can move it (§9).
export async function verifyOwnership(body: OfferBody, seller: SellerCheck): Promise<CheckResult & { asset: AssetInfo | null }> {
  const asset = await getAssetInfo(body.asset);
  if (!asset) {
    return { status: "fail", summary: "NFT not found on chain", asset, evidence: [{ id: "NFT", check: "ownership", ok: false, text: "The offer's asset does not exist on chain", source: explorerAddr(body.asset) }] };
  }
  const expected = seller.merchant ? seller.merchant.vaultWallet : body.seller.wallet;
  const owned = asset.owner === expected;
  const ev: Evidence[] = [
    {
      id: "NFT",
      check: "ownership",
      ok: owned,
      text: owned ? "NFT is held by this seller" : "NFT belongs to someone else",
      source: explorerAddr(asset.address),
    },
  ];
  const delegateOk = asset.transferDelegate === settlementKey().publicKey.toBase58();
  ev.push({ id: "DELEGATE", check: "ownership", ok: delegateOk, text: delegateOk ? "Listed for atomic settlement" : "Not listed for settlement (no transfer delegate)" });
  return { status: owned && delegateOk ? "pass" : "fail", summary: owned ? (delegateOk ? "Seller holds the NFT" : "Seller holds the NFT but it isn't listed") : "NFT belongs to someone else", evidence: ev, asset };
}

// Origin record: memo exists, was anchored by our key, and its hash equals the asset's registration_hash,
// which also equals the hash of the full record we hold.
export async function verifyOrigin(body: OfferBody, asset: AssetInfo | null): Promise<CheckResult & { record: Record<string, unknown> | null }> {
  const claims = Boolean(body.origin_sig || asset?.attributes.origin_sig);
  if (!asset || !asset.attributes.origin_sig || !asset.attributes.registration_hash) {
    return {
      status: claims ? "fail" : "neutral",
      summary: claims ? "Claims an origin record that the NFT doesn't carry" : "No origin record",
      evidence: [{ id: "ORIGIN", check: "origin", ok: claims ? false : null, text: claims ? "Origin record claimed but missing on the NFT" : "Item has no origin record" }],
      record: null,
    };
  }
  const sig = asset.attributes.origin_sig;
  const ev: Evidence[] = [];
  if (body.origin_sig && body.origin_sig !== sig) {
    ev.push({ id: "ORIGIN", check: "origin", ok: false, text: "Offer cites a different origin record than the NFT" });
    return { status: "fail", summary: "Origin record mismatch", evidence: ev, record: null };
  }
  const anchored = await readRecord(sig);
  const memoOk =
    anchored !== null &&
    anchored.record.t === "origin" &&
    anchored.record.asset === asset.address &&
    anchored.record.h === asset.attributes.registration_hash &&
    anchored.signer === anchoringKey().publicKey.toBase58();
  ev.push({
    id: "MEMO",
    check: "origin",
    ok: memoOk,
    text: memoOk
      ? `Origin record anchored ${anchored!.blockTime ? new Date(anchored!.blockTime * 1000).toISOString().slice(0, 10) : ""} matches the NFT`
      : "Origin memo missing, from another signer, or its hash doesn't match the NFT",
    source: explorerTx(sig),
  });
  const full = await db().query.records.findFirst({ where: eq(schema.records.sig, sig) });
  const recomputed = full ? sha256Hex(canonicalJson(full.payload)) : null;
  const hashOk = recomputed === asset.attributes.registration_hash;
  ev.push({ id: "HASH", check: "origin", ok: hashOk, text: hashOk ? "Recomputed registration hash matches" : "Full registration record missing or its hash differs" });
  const ok = memoOk && hashOk;
  return { status: ok ? "pass" : "fail", summary: ok ? "Origin record verified" : "Origin record fails", evidence: ev, record: (full?.payload as Record<string, unknown>) ?? null };
}

export const REPLICA_TERMS = [/\b1\s*:\s*1\b/i, /mirror quality/i, /\breplica\b/i, /\binspired\b/i, /\bsuper ?fake\b/i, /\bAAA\b/, /\bdupe\b/i, /\bunbranded\b/i, /\bfactory direct\b/i];

export function listingTextCheck(body: OfferBody, originPrice: bigint | null): CheckResult & { risk: number } {
  const ev: Evidence[] = [];
  let risk = 0;
  const text = `${body.title} ${body.description} ${body.pitch}`;
  const hits = REPLICA_TERMS.filter((re) => re.test(text)).map((re) => text.match(re)![0]);
  if (hits.length) {
    risk += 35;
    ev.push({ id: "TEXT", check: "listing", ok: false, text: `Replica language: ${[...new Set(hits)].join(", ")}` });
  }
  if (originPrice && originPrice > 0n) {
    const ratio = Number(BigInt(body.price_units)) / Number(originPrice);
    if (ratio < 0.5) {
      risk += 30;
      ev.push({ id: "PRICE", check: "listing", ok: false, text: `Price is ${Math.round(ratio * 100)}% of the origin price ($${toUsdc(originPrice).toFixed(0)})` });
    } else {
      ev.push({ id: "PRICE", check: "listing", ok: true, text: `Price is ${Math.round(ratio * 100)}% of the origin price` });
    }
  }
  return { status: risk ? "fail" : "pass", summary: risk ? "Listing has warning signs" : "Listing text and price look normal", evidence: ev, risk };
}

async function walletAgeDays(address: string): Promise<number | null> {
  try {
    let before: string | undefined;
    let oldest: number | null = null;
    for (let page = 0; page < 3; page++) {
      const sigs = await connection().getSignaturesForAddress(new PublicKey(address), { limit: 1000, before });
      if (!sigs.length) break;
      const last = sigs[sigs.length - 1];
      oldest = last.blockTime ?? oldest;
      if (sigs.length < 1000) break;
      before = last.signature;
    }
    return oldest ? (Date.now() / 1000 - oldest) / 86_400 : null;
  } catch {
    return null;
  }
}

// Seller risk 0-100 from signals S1... (§9): account age, on-chain sales, registry history.
export async function sellerRisk(body: OfferBody, seller: SellerCheck, listing: { risk: number }): Promise<CheckResult & { score: number }> {
  const ev: Evidence[] = [];
  let score = 20;
  const wallet = seller.merchant?.vaultWallet ?? body.seller.wallet;
  const age = await walletAgeDays(wallet);
  if (age === null || age < 1) {
    score += 15;
    ev.push({ id: "S1", check: "risk", ok: false, text: "Seller wallet has little or no history", source: explorerAddr(wallet) });
  } else {
    score -= Math.min(10, Math.floor(age / 30) * 2);
    ev.push({ id: "S1", check: "risk", ok: true, text: `Seller wallet active for ${Math.floor(age)} days`, source: explorerAddr(wallet) });
  }
  const [{ n }] = await db()
    .select({ n: count() })
    .from(schema.orders)
    .where(and(eq(schema.orders.sellerWallet, body.seller.wallet), eq(schema.orders.status, "paid")));
  if (n > 0) score -= Math.min(15, n * 3);
  ev.push({ id: "S2", check: "risk", ok: n > 0 ? true : null, text: n ? `${n} settled sale${n === 1 ? "" : "s"} on VeriChainX` : "No settled sales yet" });
  if (seller.merchant) {
    const days = (Date.now() - seller.merchant.createdAt.getTime()) / 86_400_000;
    ev.push({ id: "S3", check: "risk", ok: true, text: `In the merchant registry for ${days < 1 ? "under a day" : `${Math.floor(days)} days`}` });
    if (!seller.merchant.domainVerifiedAt) score += 20;
  }
  score += listing.risk;
  score = Math.max(0, Math.min(100, score));
  return { status: score >= 60 ? "fail" : score >= 40 ? "neutral" : "pass", summary: `Seller risk ${score}/100`, evidence: ev, score };
}

export function photosResult(p: PhotoCheck | null, originStatus: CheckResult["status"]): CheckResult & { detail?: PhotoCheck } {
  if (!p) {
    return { status: "neutral", summary: originStatus === "neutral" ? "No origin fingerprint to compare against" : "Photos not compared", evidence: [] };
  }
  const evidence: Evidence[] = p.findings.slice(0, 6).map((f, i) => ({
    id: f.evidence_id || `P${i + 1}`,
    check: "photos",
    ok: f.supports === "authentic" ? true : f.supports === "counterfeit" ? false : null,
    text: f.observation,
  }));
  if (p.sameAsOriginPhotos) {
    evidence.push({ id: "PHOTOSRC", check: "photos", ok: null, text: "Listing reuses the maker's registration photos" });
  }
  return {
    status: p.verdict === "likely_authentic" ? "pass" : p.verdict === "likely_counterfeit" ? "fail" : "neutral",
    summary: `${p.summary} (photo score ${p.score}/100${p.fallbackUsed ? ", rule-based" : ""})`,
    evidence,
    detail: p,
  };
}

const RANK: Record<Recommendation, number> = { recommended: 0, caution: 1, avoid: 2, excluded: 3 };
export const rankOf = (r: Recommendation) => RANK[r];

// The guardrail (§8.1): hard failures are never recommended, whatever a model says.
export function recommend(v: Omit<Verification, "recommendation" | "reasons">): { recommendation: Recommendation; reasons: string[] } {
  const reasons: string[] = [];
  if (v.checks.seller.status === "fail") return { recommendation: "excluded", reasons: [v.checks.seller.summary] };
  if (v.checks.ownership.status === "fail") return { recommendation: "avoid", reasons: [v.checks.ownership.summary] };
  if (v.checks.origin.status === "fail") return { recommendation: "avoid", reasons: [v.checks.origin.summary] };
  if (v.checks.photos.status === "fail") return { recommendation: "avoid", reasons: ["Photos don't match the origin fingerprint"] };
  if (v.seller_risk >= 60) reasons.push(`High seller risk (${v.seller_risk})`);
  if (v.checks.listing.status === "fail") reasons.push(v.checks.listing.summary);
  if (v.product_score < 70) reasons.push(`Product score ${v.product_score}`);
  if (!reasons.length && v.seller_risk < 40) {
    return { recommendation: "recommended", reasons: ["Verified seller holds the NFT and the origin record checks out"] };
  }
  return { recommendation: "caution", reasons: reasons.length ? reasons : [`Seller risk ${v.seller_risk}`] };
}

export function productScore(origin: CheckResult, photos: PhotoCheck | null, ownership: CheckResult) {
  if (ownership.status === "fail") return 0;
  const photo = photos ? photos.score : 50;
  if (origin.status === "pass") return Math.round(50 + photo / 2);
  if (origin.status === "fail") return Math.round(photo / 4);
  return Math.round(photo * 0.7);
}

// Runs every check for one offer. `photos: false` skips the (slow) model comparison.
export async function verifyOffer(envelope: Envelope<OfferBody>, opts: { photos?: boolean } = {}): Promise<Verification> {
  const body = envelope.body;
  const seller = await verifySeller(envelope);
  const ownership = await verifyOwnership(body, seller);
  const origin = await verifyOrigin(body, ownership.asset);
  const originItem = ownership.asset
    ? await db().query.items.findFirst({ where: and(eq(schema.items.asset, ownership.asset.address), eq(schema.items.originSig, ownership.asset.attributes.origin_sig ?? "")) })
    : undefined;
  let photo: PhotoCheck | null = null;
  if (opts.photos !== false && origin.status === "pass" && originItem?.fingerprint && originItem.registrationHash) {
    photo = await comparePhotos(body.photos, originItem.fingerprint, originItem.registrationHash);
  }
  const photos = photosResult(photo, origin.status);
  const listing = listingTextCheck(body, originItem?.priceUsdc ?? null);
  const risk = await sellerRisk(body, seller, listing);
  const base = {
    offer_id: body.offer_id,
    product_score: productScore(origin, photo, ownership),
    seller_risk: risk.score,
    verified_seller: seller.status === "pass",
    checks: {
      seller: strip(seller),
      ownership: strip(ownership),
      origin: strip(origin),
      photos,
      listing: strip(listing),
      risk,
    },
    evidence: [...seller.evidence, ...ownership.evidence, ...origin.evidence, ...photos.evidence, ...listing.evidence, ...risk.evidence],
  };
  return { ...base, ...recommend(base) };
}

function strip(c: CheckResult): CheckResult {
  return { status: c.status, summary: c.summary, evidence: c.evidence };
}

export { parseAccount };
