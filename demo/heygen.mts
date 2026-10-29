// Renders each narration line as a HeyGen avatar clip: demo/out/voice/<id>.mp4, its audio as <id>.wav,
// and durations.json, the same outputs as voice.mts. Clips are cached by text, so re-runs only render
// changed lines.
//   npx tsx demo/heygen.mts avatars   list avatars and talking photos
//   npx tsx demo/heygen.mts voices    list voices
//   npx tsx demo/heygen.mts           render (HEYGEN_API_KEY, HEYGEN_AVATAR_ID, HEYGEN_VOICE_ID;
//                                     HEYGEN_AVATAR_TYPE=avatar|talking_photo, default avatar)
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const KEY = process.env.HEYGEN_API_KEY;
if (!KEY) throw new Error("Set HEYGEN_API_KEY in .env.local");
const api = async (path: string, init?: RequestInit) => {
  const res = await fetch(`https://api.heygen.com${path}`, { ...init, headers: { "X-Api-Key": KEY, "Content-Type": "application/json", ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`HeyGen ${path} ${res.status}: ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  return body.data;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const mode = process.argv[2];
if (mode === "avatars") {
  const d = await api("/v2/avatars");
  for (const a of d.avatars ?? []) console.log(`avatar        ${a.avatar_id}  ${a.avatar_name}`);
  for (const t of d.talking_photos ?? []) console.log(`talking_photo ${t.talking_photo_id}  ${t.talking_photo_name}`);
  process.exit(0);
}
if (mode === "voices") {
  const d = await api("/v2/voices");
  for (const v of d.voices ?? []) console.log(`${v.voice_id}  ${v.name}  ${v.language ?? ""}  ${v.gender ?? ""}`);
  process.exit(0);
}

const avatarId = process.env.HEYGEN_AVATAR_ID;
const voiceId = process.env.HEYGEN_VOICE_ID;
if (!avatarId || !voiceId) throw new Error("Set HEYGEN_AVATAR_ID and HEYGEN_VOICE_ID (see `avatars` and `voices`)");
const type = process.env.HEYGEN_AVATAR_TYPE === "talking_photo" ? "talking_photo" : "avatar";

const dir = "demo/out/voice";
mkdirSync(dir, { recursive: true });
const manifestFile = `${dir}/heygen.json`;
const manifest: Record<string, string> = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : {};
const lines: { id: string; speech: string }[] = JSON.parse(readFileSync("demo/narration.json", "utf8"));
const keyFor = (speech: string) => createHash("sha256").update(`${avatarId}|${voiceId}|${speech}`).digest("hex");

const character = type === "avatar" ? { type, avatar_id: avatarId, avatar_style: "normal" } : { type, talking_photo_id: avatarId };
const pending = new Map<string, string>(); // line id → video id
for (const { id, speech } of lines) {
  if (manifest[id] === keyFor(speech) && existsSync(`${dir}/${id}.mp4`)) continue;
  const d = await api("/v2/video/generate", {
    method: "POST",
    body: JSON.stringify({
      video_inputs: [{ character, voice: { type: "text", input_text: speech, voice_id: voiceId }, background: { type: "color", value: "#15233f" } }],
      dimension: { width: 720, height: 720 },
    }),
  });
  pending.set(id, d.video_id);
  console.log(`submitted ${id}`);
  await sleep(600);
}

while (pending.size) {
  await sleep(10_000);
  for (const [id, videoId] of pending) {
    const s = await api(`/v1/video_status.get?video_id=${videoId}`);
    if (s.status === "failed") throw new Error(`${id} failed: ${JSON.stringify(s.error)}`);
    if (s.status !== "completed") continue;
    writeFileSync(`${dir}/${id}.mp4`, Buffer.from(await (await fetch(s.video_url)).arrayBuffer()));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", `${dir}/${id}.mp4`, "-vn", "-ar", "44100", "-ac", "1", `${dir}/${id}.wav`]);
    manifest[id] = keyFor(lines.find((l) => l.id === id)!.speech);
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    pending.delete(id);
    console.log(`done ${id} (${pending.size} left)`);
  }
}

const durations: Record<string, number> = {};
for (const { id } of lines) {
  durations[id] = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", `${dir}/${id}.wav`], { encoding: "utf8" }));
}
writeFileSync(`${dir}/durations.json`, JSON.stringify(durations));
console.log(Object.entries(durations).map(([k, v]) => `${k} ${v.toFixed(1)}s`).join(" · "));
