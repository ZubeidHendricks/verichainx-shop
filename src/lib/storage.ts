import { put } from "@vercel/blob";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { appUrl, baseUrl, env } from "./env";

// Photos, fingerprint crops and NFT metadata JSON (§6). Vercel Blob when BLOB_READ_WRITE_TOKEN is set,
// otherwise files under .data/blob served by /api/files/<path>.
export const LOCAL_ROOT = path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "blob");

export async function storeFile(name: string, body: Buffer | string, contentType: string): Promise<string> {
  const clean = name.replace(/[^a-zA-Z0-9/._-]/g, "_").replace(/^\/+/, "");
  if (env().BLOB_READ_WRITE_TOKEN) {
    const blob = await put(clean, body, {
      access: "public",
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
      token: env().BLOB_READ_WRITE_TOKEN,
    });
    return blob.url;
  }
  const file = path.join(LOCAL_ROOT, clean);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  return appUrl(`/api/files/${clean}`);
}

// Reads a stored file back without an HTTP round trip when it is local.
export async function loadBytes(url: string): Promise<Buffer> {
  if (url.startsWith("data:")) return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  const local = localPath(url);
  if (local) return readFile(/* turbopackIgnore: true */ local);
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export function localPath(url: string): string | null {
  try {
    const u = new URL(url);
    if (!u.pathname.startsWith("/api/files/")) return null;
    if (u.origin !== new URL(baseUrl()).origin) return null;
    const rel = decodeURIComponent(u.pathname.slice("/api/files/".length));
    const file = path.join(LOCAL_ROOT, rel);
    return file.startsWith(LOCAL_ROOT + path.sep) ? file : null;
  } catch {
    return null;
  }
}
