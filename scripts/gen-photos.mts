// Generates the seed catalogue's product photos with Muse Image (Meta Model API) into seed/photos.
// Existing files are kept, so this only spends on what's missing.
import { config } from "dotenv";
import { existsSync, writeFileSync } from "node:fs";
import sharp from "sharp";

import { MERCHANTS } from "../seed/catalog";

config({ path: ".env.local", quiet: true });
const key = process.env.META_API_KEY;
if (!key) throw new Error("META_API_KEY is not set");

const jobs = MERCHANTS.flatMap((m) => m.items.flatMap((i) => i.photos)).filter((p) => !existsSync(`seed/photos/${p.file}`));
console.log(`${jobs.length} photos to generate`);
await Promise.all(
  jobs.map(async (p, i) => {
    await new Promise((r) => setTimeout(r, i * 1500));
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch("https://api.meta.ai/v1/images/generations", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: "muse-image-1.0", prompt: p.prompt, n: 1, size: "1024x1024" }),
          signal: AbortSignal.timeout(180_000),
        });
        if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
        const j = (await res.json()) as { data: { b64_json: string }[] };
        const jpeg = await sharp(Buffer.from(j.data[0].b64_json, "base64")).resize(1024, 1024, { fit: "inside" }).jpeg({ quality: 86 }).toBuffer();
        writeFileSync(`seed/photos/${p.file}`, jpeg);
        console.log("✓", p.file);
        return;
      } catch (err) {
        console.log(`✗ ${p.file} (attempt ${attempt}): ${(err as Error).message}`);
      }
    }
  }),
);
