"use client";

import { useEffect, useRef, useState } from "react";

import type { ChatCheck } from "@/lib/scam/check";
import type { ChatLabel, Severity } from "@/lib/scam/rules";

const MAX_SHOTS = 4;

const LABEL: Record<ChatLabel, { text: string; color: string }> = {
  avoid: { text: "Stop here", color: "var(--fail)" },
  caution: { text: "Be careful", color: "var(--warn)" },
  no_flags: { text: "No warning signs found", color: "var(--pass)" },
};

const SEVERITY: Record<Severity, { text: string; color: string }> = {
  high: { text: "Serious", color: "var(--fail)" },
  medium: { text: "Warning", color: "var(--warn)" },
  low: { text: "Minor", color: "var(--muted)" },
};

const EXAMPLE = `Them: Hi yes it's still available, lots of people are asking so first to pay gets it
Me: Great, can I come see it tomorrow?
Them: I'm out of town for work, my cousin will deliver it. Just send a $50 deposit by Zelle to hold it for you
Them: Also I sent you a verification code to make sure you're real, can you send me the code?`;

// Phone screenshots can be large; shrink them in the browser so four fit in one request.
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.85));
  } catch {
    return file;
  }
}

type Shot = { file: File; url: string };

export function ScamCheck() {
  const [text, setText] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ChatCheck | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const shotsRef = useRef(shots);

  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);
  useEffect(() => () => shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  function addFiles(list: FileList | File[]) {
    const images = Array.from(list).filter((f) => f.type.startsWith("image/"));
    setShots((cur) => [...cur, ...images.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_SHOTS));
  }

  function removeShot(i: number) {
    setShots((cur) => {
      URL.revokeObjectURL(cur[i].url);
      return cur.filter((_, j) => j !== i);
    });
  }

  // Pasting a screenshot (Cmd/Ctrl+V) anywhere on the form adds it.
  function onPaste(e: React.ClipboardEvent) {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() && !shots.length) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const form = new FormData();
      form.set("text", text);
      for (const s of shots) form.append("screenshot", await shrink(s.file), "screenshot.jpg");
      const res = await fetch("/api/scam-check", { method: "POST", body: form });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "The check failed. Try again.");
      setResult(body as ChatCheck);
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ready = Boolean(text.trim() || shots.length);

  return (
    <div className="grid gap-8">
      <form onSubmit={submit} onPaste={onPaste} className="raised grid gap-5 p-5 sm:p-6">
        <div className="grid gap-2">
          <label htmlFor="chat" className="font-semibold">
            Paste the chat
          </label>
          <p className="text-sm text-[var(--ink-soft)]">
            Start the other person&apos;s lines with <span className="mono">Them:</span> and yours with <span className="mono">Me:</span> if you can, so
            only what they wrote is checked.
          </p>
          <textarea
            id="chat"
            className="field min-h-40 resize-y"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={8000}
            placeholder={"Them: Is this still available?\nMe: Yes…"}
          />
          <button type="button" className="link justify-self-start text-sm" onClick={() => setText(EXAMPLE)}>
            Try an example
          </button>
        </div>

        <div className="grid gap-2">
          <span className="font-semibold">Or add screenshots</span>
          <p className="text-sm text-[var(--ink-soft)]">
            Up to {MAX_SHOTS}: the listing, their profile (it shows when they joined and their ratings) and the chat. You can also paste an image.
          </p>
          <div className="flex flex-wrap gap-3">
            {shots.map((s, i) => (
              <div key={s.url} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                <img src={s.url} alt={`Screenshot ${i + 1}`} className="h-28 w-20 rounded-lg border border-[var(--rule)] object-cover" />
                <button
                  type="button"
                  onClick={() => removeShot(i)}
                  className="absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full bg-[var(--ink)] text-sm text-[var(--sheet)]"
                  aria-label={`Remove screenshot ${i + 1}`}
                >
                  ×
                </button>
              </div>
            ))}
            {shots.length < MAX_SHOTS && (
              <label className="grid h-28 w-20 cursor-pointer place-items-center rounded-lg border border-dashed border-[var(--ink-soft)] text-center text-xs text-[var(--ink-soft)] hover:border-[var(--ink)]">
                <span>
                  <span className="block text-2xl leading-none">+</span>Add
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
            {busy ? (shots.length ? "Reading screenshots…" : "Checking…") : "Check for scam signs"}
          </button>
          <span className="text-sm text-[var(--ink-soft)]">We don&apos;t keep what you share.</span>
        </div>
        {error && (
          <p role="alert" className="text-sm text-[var(--fail)]">
            {error}
          </p>
        )}
      </form>

      <div ref={resultRef} aria-live="polite">
        {result && <Result r={result} />}
      </div>
    </div>
  );
}

function Result({ r }: { r: ChatCheck }) {
  const l = LABEL[r.label];
  return (
    <section className="reveal grid gap-6">
      <div className="raised grid gap-3 p-5 sm:p-6" style={{ borderTop: `4px solid ${l.color}` }}>
        <p className="eyebrow">Result</p>
        <h2 className="display text-3xl" style={{ color: l.color }}>
          {l.text}
        </h2>
        <p className="text-[var(--ink)]">{r.summary}</p>
        {r.fallbackUsed && <p className="text-sm text-[var(--ink-soft)]">The screenshots couldn&apos;t be read, so only the pasted text was checked.</p>}
      </div>

      {r.signals.length > 0 && (
        <div className="grid gap-3">
          <h3 className="display text-xl">What we found</h3>
          <ul className="grid gap-3">
            {r.signals.map((s) => (
              <li key={s.id} className="sheet grid gap-2 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="eyebrow rounded-full px-2 py-0.5" style={{ color: SEVERITY[s.severity].color, background: "var(--vellum)" }}>
                    {SEVERITY[s.severity].text}
                  </span>
                  <span className="font-semibold">{s.title}</span>
                </div>
                <blockquote className="border-l-2 border-[var(--rule)] pl-3 text-sm italic text-[var(--ink-soft)]">{s.evidence}</blockquote>
                <p className="text-sm">{s.why}</p>
                <p className="text-sm">
                  <span className="font-semibold">What to do: </span>
                  {s.advice}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="sheet grid gap-2 p-4">
        <h3 className="font-semibold">Safe habits for every Marketplace deal</h3>
        <ul className="grid list-disc gap-1 pl-5 text-sm text-[var(--ink-soft)]">
          {r.safeHabits.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      </div>

      {r.read && (
        <details className="sheet p-4 text-sm">
          <summary className="cursor-pointer font-semibold">What we read from the screenshots</summary>
          <dl className="mt-3 grid gap-1 text-[var(--ink-soft)]">
            {r.read.item && <div>Item: {r.read.item}</div>}
            {r.read.price && <div>Price: {r.read.price}</div>}
            {r.read.joined && <div>Profile: {r.read.joined}</div>}
            {r.read.ratings != null && <div>Ratings: {r.read.ratings}</div>}
          </dl>
          {r.read.transcript && <pre className="mono mt-3 whitespace-pre-wrap">{r.read.transcript}</pre>}
        </details>
      )}

      <p className="text-xs text-[var(--muted)]">
        This checks the conversation for common scam patterns. It doesn&apos;t say whether a person is honest. If you think you&apos;ve been scammed, report the
        listing to Facebook and contact your bank.
      </p>
    </section>
  );
}
