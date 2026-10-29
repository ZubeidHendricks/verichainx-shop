// SAM 3.1 on the Meta Model API, ported from GlobalChain Muse (globalchain/sam.py).
// It returns one text line per frame:
//   <0f>0<|box;x1=..;y1=..;x2=..;y2=..;w=..;h=..|><|mask;x=0;y=0;data=H,W,~...|>,2<|box;...|>...
// Box corners are source pixels; w/h repeat the source frame size. Only the boxes are used.
import { env } from "../env";
import { dataUrl, type Box, type Img } from "./images";
import { META_API_BASE } from "./models";

export type Detection = Box & { objectId: number; frameW: number; frameH: number };

const FRAME = /^<(\d+)f>/;
const RECORD =
  /(\d+)<\|box;x1=(-?\d+);y1=(-?\d+);x2=(-?\d+);y2=(-?\d+);w=(\d+);h=(\d+)(?:;c=[\d.]+)?\|><\|mask;x=0;y=0;(?:c=[\d.]+;)?data=(\d+),(\d+),([~!])(.*?)\|>/g;

export function parseSamOutput(text: string): Detection[] {
  const out: Detection[] = [];
  for (const line of text.split("\n")) {
    if (!FRAME.test(line.trim())) continue;
    for (const m of line.matchAll(RECORD)) {
      const [objectId, x1, y1, x2, y2, frameW, frameH] = m.slice(1, 8).map(Number);
      out.push({ objectId, x1, y1, x2, y2, frameW, frameH });
    }
  }
  return out;
}

const area = (d: Box) => Math.max(0, d.x2 - d.x1) * Math.max(0, d.y2 - d.y1);

export function bestDetection(dets: Detection[]): Detection | null {
  return dets.reduce<Detection | null>((best, d) => (!best || area(d) > area(best) ? d : best), null);
}

// Rescales a detection into the image's own pixel frame.
export function toImageBox(d: Detection, img: Img): Box {
  const sx = img.width / d.frameW;
  const sy = img.height / d.frameH;
  return { x1: d.x1 * sx, y1: d.y1 * sy, x2: d.x2 * sx, y2: d.y2 * sy };
}

export const samAvailable = () => Boolean(env().META_API_KEY);

export async function segment(img: Img, prompt: string): Promise<Detection[]> {
  try {
    return await segmentOnce(img, prompt);
  } catch {
    // One retry for transient network errors and 5xx.
    return segmentOnce(img, prompt);
  }
}

async function segmentOnce(img: Img, prompt: string): Promise<Detection[]> {
  const res = await fetch(`${META_API_BASE}/responses`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env().META_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: env().SAM_MODEL,
      input: [
        {
          type: "message",
          role: "user",
          content: [
            { type: "input_text", text: prompt },
            { type: "input_image", image_url: dataUrl(img) },
          ],
        },
      ],
      // Boxes are all we use; one_bit keeps the mask payload small.
      metadata: { mask_encoding: "one_bit" },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`SAM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { output_text?: string; output?: { content?: { text?: string }[] }[] };
  const text =
    body.output_text ??
    (body.output ?? []).flatMap((o) => o.content ?? []).map((c) => c.text ?? "").join("\n");
  return parseSamOutput(text);
}
