import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";

import { db, schema } from "@/db";
import { hmacHex, randomToken, safeEqual } from "./crypto";
import { baseUrl, env } from "./env";

const COOKIE = "vcx_session";
const TTL_SECONDS = 7 * 24 * 3600;

export function sealSession(merchantId: string, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ m: merchantId, exp: Math.floor(now / 1000) + TTL_SECONDS })).toString("base64url");
  return `${payload}.${hmacHex(env().SESSION_SECRET, payload)}`;
}

export function openSession(value: string | undefined, now = Date.now()): string | null {
  if (!value) return null;
  const [payload, mac] = value.split(".");
  if (!payload || !mac || !safeEqual(mac, hmacHex(env().SESSION_SECRET, payload))) return null;
  try {
    const { m, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof m === "string" && exp * 1000 > now ? m : null;
  } catch {
    return null;
  }
}

// HTTP-only signed cookie (§11.4).
export async function setMerchantSession(merchantId: string) {
  (await cookies()).set(COOKIE, sealSession(merchantId), {
    httpOnly: true,
    sameSite: "lax",
    secure: baseUrl().startsWith("https://"),
    path: "/",
    maxAge: TTL_SECONDS,
  });
}

export async function clearMerchantSession() {
  (await cookies()).delete(COOKIE);
}

export async function currentMerchant() {
  const id = openSession((await cookies()).get(COOKIE)?.value);
  if (!id) return null;
  return (await db().query.merchants.findFirst({ where: eq(schema.merchants.id, id) })) ?? null;
}

// Single-use values with a TTL: SIWS nonces and Shopify OAuth state (§15).
export async function issueNonce(purpose: string, data: unknown, ttlSeconds = 600) {
  const value = randomToken(18);
  await db().insert(schema.nonces).values({ value, purpose, data, expiresAt: new Date(Date.now() + ttlSeconds * 1000) });
  return value;
}

export async function consumeNonce(value: string, purpose: string) {
  const [row] = await db()
    .update(schema.nonces)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.nonces.value, value), eq(schema.nonces.purpose, purpose), isNull(schema.nonces.usedAt), gt(schema.nonces.expiresAt, new Date())))
    .returning();
  return row ?? null;
}
