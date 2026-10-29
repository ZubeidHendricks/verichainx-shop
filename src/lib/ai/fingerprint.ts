// Origin fingerprint (§5.2, §9), ported from GlobalChain Muse's register_product: a vision model picks
// the marks that identify this one item, SAM 3.1 finds each mark in the photos, and the crops become the
// fingerprint R1, R2, ... A vision-model box is the fallback when SAM is unavailable or finds nothing.
import { z } from "zod";

import type { Fingerprint, FingerprintMark } from "@/db/schema";
import { canonicalJson } from "../canonical";
import { storeFile } from "../storage";
import { crop, type Box, type Img } from "./images";
import { reasonJson } from "./reason";
import { bestDetection, samAvailable, segment, toImageBox } from "./sam";

export const MAX_MARKS = 6;

const FEATURES_PROMPT = `You help a maker register an item so it can be recognised later, when it is resold.
Look at the photos and choose up to ${MAX_MARKS} visible features that identify this particular item and
would be hard to copy exactly: hallmarks or stamps, serial or date codes, signatures, logo hardware,
stitching, weave or bead patterns, tags, distinctive wear.

Rules:
- Only choose features you can see in the photos.
- sam_prompt is a short noun phrase naming one kind of object for a segmentation model, for example
  "leather tag" or "metal clasp". Never use commas, "and" or "or" in it.
- why is one sentence on what makes this feature identifying.
- photo is the index of the photo where the feature is clearest; box is its bounding box in that photo
  as [x1, y1, x2, y2] on a 0-1000 scale.

Reply with JSON only:
{"features": [{"name": "...", "sam_prompt": "...", "why": "...", "photo": 0, "box": [x1, y1, x2, y2]}]}`;

const featureSchema = z.object({
  features: z
    .array(
      z.object({
        name: z.string().min(1),
        sam_prompt: z.string().min(1),
        why: z.string().default(""),
        photo: z.coerce.number().int().min(0).default(0),
        box: z.array(z.coerce.number()).length(4).optional(),
      }),
    )
    .min(1),
});

type Feature = z.infer<typeof featureSchema>["features"][number];

export function validPrompt(prompt: string) {
  // SAM 3.1 segments one concept per prompt; lists split it.
  const words = prompt.trim().split(/\s+/);
  return words.length > 0 && words.length <= 5 && !prompt.includes(",") && !words.includes("and") && !words.includes("or");
}

export function cleanFeatures(features: Feature[], photoCount: number): Feature[] {
  const seen = new Set<string>();
  const out: Feature[] = [];
  for (const f of features) {
    const name = f.name.trim();
    const prompt = f.sam_prompt.trim().toLowerCase();
    if (!name || seen.has(name.toLowerCase()) || !validPrompt(prompt)) continue;
    seen.add(name.toLowerCase());
    out.push({ ...f, name, sam_prompt: prompt, photo: Math.min(f.photo, photoCount - 1) });
  }
  return out.slice(0, MAX_MARKS);
}

export const imagePart = (img: Img) => ({ type: "file" as const, mediaType: "image/jpeg", data: img.jpeg });

// A 0-1000 box from the model, in the image's pixel frame; null if it is degenerate.
export function scaleBox(box: number[] | undefined, img: Img): Box | null {
  if (!box) return null;
  const [a, b, c, d] = box.map((v) => Math.max(0, Math.min(1000, v)));
  const x1 = Math.min(a, c), x2 = Math.max(a, c), y1 = Math.min(b, d), y2 = Math.max(b, d);
  if (x2 - x1 < 10 || y2 - y1 < 10) return null;
  return { x1: (x1 / 1000) * img.width, y1: (y1 / 1000) * img.height, x2: (x2 / 1000) * img.width, y2: (y2 / 1000) * img.height };
}

const WHOLE_ITEM: Feature = {
  name: "Whole item",
  sam_prompt: "product",
  why: "No model was available to choose marks; the whole item is kept as the reference.",
  photo: 0,
  box: [100, 100, 900, 900],
};

// Finds one feature across photos: SAM's largest detection, else the model's own box.
export async function locate(images: Img[], f: Feature, useSam: boolean): Promise<{ photo: number; box: Box; via: string } | null> {
  if (useSam) {
    const found = await Promise.all(
      images.map(async (img, i) => {
        try {
          const d = bestDetection(await segment(img, f.sam_prompt));
          return d ? { photo: i, box: toImageBox(d, img) } : null;
        } catch (err) {
          console.warn(`[sam] ${f.sam_prompt} on photo ${i}: ${(err as Error).message.slice(0, 120)}`);
          return null;
        }
      }),
    );
    const best = found
      .filter((x): x is { photo: number; box: Box } => x !== null)
      .sort((a, b) => (b.box.x2 - b.box.x1) * (b.box.y2 - b.box.y1) - (a.box.x2 - a.box.x1) * (a.box.y2 - a.box.y1))[0];
    if (best) return { ...best, via: "sam" };
  }
  const img = images[f.photo] ?? images[0];
  const box = scaleBox(f.box, img);
  return box ? { photo: images.indexOf(img), box, via: "model-box" } : null;
}

export async function buildFingerprint(args: {
  storageKey: string;
  details: Record<string, unknown>;
  images: Img[];
}): Promise<Fingerprint> {
  const { images } = args;
  const chosen = await reasonJson({
    task: "fingerprint",
    kind: "vision",
    system: FEATURES_PROMPT,
    content: [
      { type: "text", text: canonicalJson(args.details) },
      ...images.flatMap((img, i) => [{ type: "text" as const, text: `Maker photo ${i}:` }, imagePart(img)]),
    ],
    schema: featureSchema,
    fallback: () => ({ features: [WHOLE_ITEM] }),
  });
  let features = cleanFeatures(chosen.value.features, images.length);
  let fallbackUsed = chosen.fallbackUsed;
  if (!features.length) {
    features = [WHOLE_ITEM];
    fallbackUsed = true;
  }

  const useSam = samAvailable() && !fallbackUsed;
  const located = await Promise.all(features.map((f) => locate(images, f, useSam)));
  const marks: FingerprintMark[] = [];
  let segmentation = "none";
  for (const [i, f] of features.entries()) {
    const loc = located[i];
    if (!loc) continue;
    const c = await crop(images[loc.photo], loc.box);
    const id = `R${marks.length + 1}`;
    const url = await storeFile(`${args.storageKey}/crops/${id}-${c.sha256.slice(0, 12)}.jpg`, c.jpeg, "image/jpeg");
    if (loc.via === "sam") segmentation = "sam-3.1";
    else if (segmentation === "none") segmentation = "model-box";
    marks.push({
      id,
      name: f.name,
      samPrompt: f.sam_prompt,
      why: f.why,
      photo: loc.photo,
      box: { x1: Math.round(loc.box.x1), y1: Math.round(loc.box.y1), x2: Math.round(loc.box.x2), y2: Math.round(loc.box.y2) },
      crop: url,
      cropSha256: c.sha256,
    });
  }
  return {
    marks,
    photoSha256: images.map((i) => i.sha256),
    engine: { features: chosen.model, segmentation },
    fallbackUsed,
  };
}
