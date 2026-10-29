import { readFile } from "node:fs/promises";
import path from "node:path";

import { LOCAL_ROOT } from "@/lib/storage";

const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".json": "application/json", ".webp": "image/webp" };

// Serves locally stored files when Vercel Blob isn't configured.
export async function GET(_req: Request, ctx: RouteContext<"/api/files/[...path]">) {
  const rel = (await ctx.params).path.join("/");
  const file = path.join(LOCAL_ROOT, rel);
  if (!file.startsWith(LOCAL_ROOT + path.sep)) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(file);
    return new Response(body, {
      headers: {
        "Content-Type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
