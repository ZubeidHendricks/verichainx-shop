import { createHash } from "node:crypto";

// Canonical JSON: keys sorted at every level, no whitespace. Used for memo records (§7.3) and
// agent envelope signatures (§10), so anyone can recompute the same bytes.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object" && value.constructor === Object) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    );
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export const MEMO_PREFIX = "vcx1:";
export const MEMO_MAX_BYTES = 500;

export function memoText(record: Record<string, unknown>): string {
  const text = MEMO_PREFIX + canonicalJson(record);
  const size = Buffer.byteLength(text, "utf8");
  if (size > MEMO_MAX_BYTES) throw new Error(`memo is ${size} bytes, limit ${MEMO_MAX_BYTES}`);
  return text;
}

export function parseMemo(text: string): Record<string, unknown> | null {
  if (!text.startsWith(MEMO_PREFIX)) return null;
  try {
    return JSON.parse(text.slice(MEMO_PREFIX.length));
  } catch {
    return null;
  }
}
