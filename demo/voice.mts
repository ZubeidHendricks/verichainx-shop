// Renders demo/narration.json to demo/out/voice/<id>.wav and writes durations.json.
// Uses ElevenLabs when ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID are set (ELEVENLABS_MODEL, default
// eleven_multilingual_v2), else Groq Orpheus (DEMO_VOICE, default "troy"), else macOS `say`
// (DEMO_SAY_VOICE, default "Samantha").
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const lines: { id: string; speech: string }[] = JSON.parse(readFileSync("demo/narration.json", "utf8"));
const dir = "demo/out/voice";
mkdirSync(dir, { recursive: true });

async function groq(text: string, file: string) {
  if (!process.env.GROQ_API_KEY) return false;
  const res = await fetch("https://api.groq.com/openai/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "canopylabs/orpheus-v1-english", voice: process.env.DEMO_VOICE ?? "troy", input: text, response_format: "wav" }),
  });
  if (!res.ok) {
    console.warn(`groq tts unavailable (${res.status}); using say`);
    return false;
  }
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return true;
}

async function elevenlabs(text: string, file: string, previous?: string, next?: string) {
  const key = process.env.ELEVENLABS_API_KEY;
  const voice = process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voice) return false;
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
    // Neighbouring lines keep the delivery consistent from clip to clip.
    body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL ?? "eleven_multilingual_v2", previous_text: previous, next_text: next }),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const mp3 = file.replace(/\.wav$/, ".mp3");
  writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", mp3, "-ar", "44100", "-ac", "1", file]);
  return true;
}

let useGroq = !(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID);
const durations: Record<string, number> = {};
for (const [i, { id, speech }] of lines.entries()) {
  const file = `${dir}/${id}.wav`;
  if (await elevenlabs(speech, file, lines[i - 1]?.speech, lines[i + 1]?.speech)) {
    // done
  } else if (!(useGroq && (await groq(speech, file)))) {
    useGroq = false;
    execFileSync("say", ["-v", process.env.DEMO_SAY_VOICE ?? "Samantha", "-r", "178", "-o", file, "--data-format=LEI16@24000", speech]);
  }
  durations[id] = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));
  console.log(`${id}: ${durations[id].toFixed(1)}s`);
}
writeFileSync(`${dir}/durations.json`, JSON.stringify(durations));
