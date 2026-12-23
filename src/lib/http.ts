import { ZodError } from "zod";

import { TemplateMismatch } from "./solana/settlement";

export class HttpError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

// Turns thrown errors into JSON responses. Errors with a `status` are the caller's fault and are
// shown as-is; anything else is logged and reported generically.
export function errorResponse(err: unknown, headers?: HeadersInit) {
  const status = (err as { status?: number })?.status;
  if (err instanceof ZodError) {
    return Response.json({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400, headers });
  }
  if (err instanceof TemplateMismatch) {
    console.error("[settlement] template mismatch:", err.message);
    return Response.json({ error: "Refused: transaction does not match the settlement template" }, { status: 409, headers });
  }
  if (typeof status === "number" && status >= 400 && status < 500) {
    // Extra machine-readable fields, e.g. a usage limit's code and reset time.
    const details = (err as { details?: Record<string, unknown> }).details;
    return Response.json({ error: (err as Error).message, ...details }, { status, headers });
  }
  console.error(err);
  return Response.json({ error: "Something went wrong. Try again." }, { status: 500, headers });
}

// Fixed-window rate limit per key (§15). In-memory, so per instance; enough to stop a burst.
const windows = new Map<string, { start: number; n: number }>();

export function rateLimit(key: string, limit: number, windowMs = 60_000) {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start > windowMs) {
    windows.set(key, { start: now, n: 1 });
    if (windows.size > 10_000) windows.clear();
    return;
  }
  if (++w.n > limit) throw new HttpError("Too many requests; slow down", 429);
}

export function clientIp(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

export const jsonSafe = (v: unknown) =>
  JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
