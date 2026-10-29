// Listing photos vs the item's origin fingerprint (§9 "Photos"), ported from GlobalChain Muse's
// verify_product origin comparison: segment the registered marks in the listing photos (E1, E2, ...),
// then ask the vision model to compare each E with the matching R crop and cite ids.
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import type { Fingerprint } from "@/db/schema";
import { canonicalJson, sha256Hex } from "../canonical";
import { crop, loadImages, normalize, pairSheet, type Img } from "./images";
import { imagePart, locate } from "./fingerprint";
import { reasonJson } from "./reason";
import { samAvailable } from "./sam";
import { loadBytes } from "../storage";

export type PhotoFinding = { evidence_id: string; observation: string; supports: "authentic" | "counterfeit" | "neutral" };

export type PhotoCheck = {
  score: number; // 0-100
  verdict: "likely_authentic" | "inconclusive" | "likely_counterfeit";
  summary: string;
  findings: PhotoFinding[];
  evidence: { id: string; feature: string; crop?: string }[];
  sameAsOriginPhotos: boolean;
  engine: string;
  fallbackUsed: boolean;
};

const SYSTEM = `You are VeriChainX, a product authentication analyst working for a shopping agent.
R1, R2, ... are crops of an item's distinctive features captured when its maker registered it. E1, E2, ...
are the same features found in a marketplace listing's photos (shown side by side in one image).
L0, L1, ... are listing photos.

Rules:
- Compare each E region with the R region for the same feature and name both in the observation. Cite
  either id as evidence_id.
- Matching specifics (engraving, placement, pattern, stitch count, wear) support authentic. Clear
  differences support counterfeit, even when the item looks well made.
- If a registered feature cannot be found in the listing, say so; missing features lower the score.
- Photos can be copied from the public origin page, so a match is evidence about the photos, not proof
  of possession.
- Prefer "inconclusive" over a confident wrong answer.

Reply with JSON only:
{"verdict": "likely_authentic" | "inconclusive" | "likely_counterfeit", "score": 0-100,
 "summary": "two sentences a shopper can read",
 "findings": [{"evidence_id": "E1", "observation": "...", "supports": "authentic" | "counterfeit" | "neutral"}]}`;

const replySchema = z.object({
  verdict: z.enum(["likely_authentic", "inconclusive", "likely_counterfeit"]),
  score: z.coerce.number().min(0).max(100),
  summary: z.string().default(""),
  findings: z
    .array(
      z.object({
        evidence_id: z.string(),
        observation: z.string(),
        supports: z.enum(["authentic", "counterfeit", "neutral"]).catch("neutral"),
      }),
    )
    .default([]),
});

export async function comparePhotos(listingPhotos: string[], fp: Fingerprint, registrationHash: string): Promise<PhotoCheck> {
  const listing = (await loadImages(listingPhotos.slice(0, 4))).filter((i): i is Img => i !== null);
  if (!listing.length) {
    return {
      score: 0, verdict: "inconclusive", summary: "The listing has no photos that could be loaded.",
      findings: [], evidence: [], sameAsOriginPhotos: false, engine: "rules", fallbackUsed: true,
    };
  }
  // Pixel-identical to the registration photos: a hash check answers this, not a model. It shows the
  // photos are the maker's, not who holds the item; ownership is checked separately on chain.
  if (listing.every((i) => fp.photoSha256.includes(i.sha256) || fp.photoSha256.includes(i.sourceSha256))) {
    return {
      score: 80, verdict: "likely_authentic",
      summary: "The listing photos are the maker's own registration photos (identical files).",
      findings: [], evidence: [], sameAsOriginPhotos: true, engine: "sha256", fallbackUsed: false,
    };
  }
  const key = sha256Hex(canonicalJson({ l: listing.map((i) => i.sha256), r: registrationHash, v: 3 }));
  const cached = await db().query.photoChecks.findFirst({ where: eq(schema.photoChecks.key, key) });
  if (cached) return cached.result as PhotoCheck;

  const origin = await Promise.all(fp.marks.map(async (m) => ({ mark: m, jpeg: await loadBytes(m.crop).catch(() => null) })));
  const useSam = samAvailable() && !fp.fallbackUsed;
  const pairs: { mark: (typeof fp.marks)[number]; eid: string | null; crop: Buffer | null }[] = [];
  let n = 0;
  for (const { mark } of origin) {
    const loc = await locate(listing, { name: mark.name, sam_prompt: mark.samPrompt, why: mark.why, photo: 0 }, useSam);
    const c = loc ? await crop(listing[loc.photo], loc.box) : null;
    pairs.push({ mark, eid: c ? `E${++n}` : null, crop: c?.jpeg ?? null });
  }
  const sheet = await pairSheet(
    pairs.map((p, i) => ({
      label: `${p.mark.id} (origin) vs ${p.eid ?? "not found"} (listing): ${p.mark.name}`,
      left: origin[i].jpeg,
      right: p.crop,
    })),
  );

  const validIds = new Set([...fp.marks.map((m) => m.id), ...pairs.flatMap((p) => (p.eid ? [p.eid] : [])), ...listing.map((_, i) => `L${i}`)]);
  const reply = await reasonJson({
    task: "compare_photos",
    kind: "vision",
    system: SYSTEM,
    content: [
      { type: "text", text: `Each row of the first image pairs an origin crop (left) with the same feature found in the listing (right): ${pairs.map((p) => `${p.mark.id}/${p.eid ?? "missing"} ${p.mark.name}`).join("; ")}` },
      imagePart(await normalize(sheet)),
      ...listing.slice(0, 2).flatMap((img, i) => [{ type: "text" as const, text: `L${i}: listing photo` }, imagePart(img)]),
    ],
    schema: replySchema,
    fallback: () => ({
      verdict: "inconclusive" as const,
      score: 40,
      summary: "No model was available to compare the photos with the origin fingerprint.",
      findings: [],
    }),
  });

  const result: PhotoCheck = {
    score: Math.round(reply.value.score),
    verdict: reply.value.verdict,
    summary: reply.value.summary,
    // Findings that cite evidence we didn't provide are dropped.
    findings: reply.value.findings.filter((f) => validIds.has(f.evidence_id)),
    evidence: pairs.flatMap((p) => (p.eid ? [{ id: p.eid, feature: p.mark.name }] : [])),
    sameAsOriginPhotos: false,
    engine: reply.model,
    fallbackUsed: reply.fallbackUsed,
  };
  if (!result.fallbackUsed) {
    await db().insert(schema.photoChecks).values({ key, result }).onConflictDoNothing();
  }
  return result;
}
