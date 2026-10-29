import { createHash } from "node:crypto";
import sharp from "sharp";

import { loadBytes } from "../storage";

// sha256 is of the normalized JPEG; sourceSha256 of the bytes it was made from.
export type Img = { jpeg: Buffer; width: number; height: number; sha256: string; sourceSha256: string };

// Re-encode as bounded JPEG so every model sees the same pixels we crop from.
export async function normalize(bytes: Buffer, maxSide = 1536): Promise<Img> {
  const { data, info } = await sharp(bytes)
    .rotate()
    .resize(maxSide, maxSide, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 90 })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height, sha256: sha256(data), sourceSha256: sha256(bytes) };
}

export async function loadImages(urls: string[]): Promise<(Img | null)[]> {
  return Promise.all(
    urls.map(async (u) => {
      try {
        return await normalize(await loadBytes(u));
      } catch {
        return null;
      }
    }),
  );
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export const dataUrl = (img: Img) => `data:image/jpeg;base64,${img.jpeg.toString("base64")}`;

export type Box = { x1: number; y1: number; x2: number; y2: number };

// Crops a padded box (in the image's pixel frame).
export async function crop(img: Img, box: Box, pad = 0.12, maxSide = 512) {
  const bw = box.x2 - box.x1;
  const bh = box.y2 - box.y1;
  const left = Math.max(0, Math.floor(box.x1 - bw * pad));
  const top = Math.max(0, Math.floor(box.y1 - bh * pad));
  const right = Math.min(img.width, Math.ceil(box.x2 + bw * pad));
  const bottom = Math.min(img.height, Math.ceil(box.y2 + bh * pad));
  const jpeg = await sharp(img.jpeg)
    .extract({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) })
    .resize(maxSide, maxSide, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  return { jpeg, sha256: sha256(jpeg) };
}

// One labelled grid of crop pairs (R = origin, E = listing), so any vision model sees every pair in a
// single image, whatever its per-request image limit.
export async function pairSheet(rows: { label: string; left: Buffer | null; right: Buffer | null }[], cell = 320) {
  const pad = 36;
  const width = cell * 2 + 30;
  const height = rows.length * (cell + pad) + 10;
  const tile = async (b: Buffer | null) =>
    b
      ? sharp(b).resize(cell, cell, { fit: "contain", background: "#ffffff" }).jpeg().toBuffer()
      : sharp({ create: { width: cell, height: cell, channels: 3, background: "#eeeeee" } }).jpeg().toBuffer();
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
  const labels = rows
    .map((r, i) => `<text x="10" y="${i * (cell + pad) + 26}" font-family="Helvetica, Arial" font-size="20" fill="#111">${esc(r.label)}</text>`)
    .join("");
  const composites = (
    await Promise.all(
      rows.map(async (r, i) => [
        { input: await tile(r.left), left: 10, top: i * (cell + pad) + pad },
        { input: await tile(r.right), left: cell + 20, top: i * (cell + pad) + pad },
      ]),
    )
  ).flat();
  return sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${labels}</svg>`), left: 0, top: 0 }, ...composites])
    .jpeg({ quality: 88 })
    .toBuffer();
}
