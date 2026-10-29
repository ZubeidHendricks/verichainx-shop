// Turns the raw recording into demo/out/verichainx-sol-demo.mp4: speeds up the agent's wait (only as
// far as the narration over it allows) and lays each voice clip where its caption appeared.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const out = "demo/out";
const raw = `${out}/raw/${readdirSync(`${out}/raw`).find((d) => d.startsWith("record-"))}/video.webm`;
const marks: Record<string, number> = JSON.parse(readFileSync(`${out}/marks.json`, "utf8"));
const durations: Record<string, number> = JSON.parse(readFileSync(`${out}/voice/durations.json`, "utf8"));

const a = marks.askStart + 0.5;
const b = marks.askEnd - 0.5;
const target = Math.max(durations.tools + 0.5, 4);
const factor = Math.max(1, (b - a) / target);
const at = (t: number) => (t < a ? t : t < b ? a + (t - a) / factor : t - (b - a) * (1 - 1 / factor));

const lines = Object.entries(marks)
  .filter(([k]) => k.startsWith("line:"))
  .map(([k, t]) => ({ id: k.slice(5), start: at(t) }));

// HeyGen clips (demo/heygen.mts) appear as a circular presenter in the corner while each line plays.
const SIZE = 220;
const avatars = lines.filter((l) => existsSync(`${out}/voice/${l.id}.mp4`));
const inputs = ["-i", raw, ...lines.flatMap((l) => ["-i", `${out}/voice/${l.id}.wav`]), ...avatars.flatMap((l) => ["-i", `${out}/voice/${l.id}.mp4`])];
const base = `[0:v]trim=0:${a},setpts=PTS-STARTPTS[x];[0:v]trim=${a}:${b},setpts=(PTS-STARTPTS)/${factor}[y];[0:v]trim=start=${b},setpts=PTS-STARTPTS[z];[x][y][z]concat=n=3:v=1[v0]`;
const r = SIZE / 2;
const overlays = avatars.map((l, i) => {
  const input = lines.length + 1 + i;
  const d = durations[l.id];
  return (
    `[${input}:v]crop='min(iw,ih)':'min(iw,ih)',scale=${SIZE}:${SIZE},format=yuva420p,` +
    `geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='if(lte(hypot(X-${r},Y-${r}),${r - 1}),255,0)',` +
    `fade=in:st=0:d=0.3:alpha=1,fade=out:st=${Math.max(0, d - 0.3)}:d=0.3:alpha=1,setpts=PTS-STARTPTS+${l.start.toFixed(3)}/TB[p${i}];` +
    `[v${i}][p${i}]overlay=x=W-w-28:y=H-h-28:eof_action=pass[v${i + 1}]`
  );
});
const video = [base, ...overlays].join(";").replace(new RegExp(`\\[v${avatars.length}\\]$`), "[v]");
const delays = lines.map((l, i) => `[${i + 1}:a]aresample=44100,adelay=${Math.round(l.start * 1000)}:all=1[a${i}]`).join(";");
const mix = `${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11,apad[aout]`;

execFileSync("ffmpeg", [
  "-v", "error", "-y", ...inputs,
  "-filter_complex", `${video};${delays};${mix}`,
  "-map", "[v]", "-map", "[aout]",
  "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart",
  `${out}/verichainx-sol-demo.mp4`,
], { stdio: "inherit" });

const length = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", `${out}/verichainx-sol-demo.mp4`], { encoding: "utf8" });
console.log(`agent wait ${(b - a).toFixed(1)}s at ${factor.toFixed(1)}x · ${lines.length} lines · ${Number(length).toFixed(1)}s`);
