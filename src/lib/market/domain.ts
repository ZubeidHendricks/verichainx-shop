// Domain verification by DNS TXT record (§5.1).
import { resolveTxt } from "node:dns/promises";
import { eq } from "drizzle-orm";

import { db, schema } from "@/db";
import type { Merchant } from "./merchants";

export const txtName = (domain: string) => `_vcx-verify.${domain}`;
export const txtValue = (m: Merchant) => `vcx-verify=${m.domainToken}`;

export function normalizeDomain(input: string) {
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  if (!/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d)) throw new Error("Enter a domain like example.com");
  return d;
}

async function txt(name: string) {
  try {
    return (await resolveTxt(name)).map((r) => r.join(""));
  } catch {
    return [];
  }
}

export async function checkDomain(m: Merchant, lookup = txt) {
  if (!m.domain) throw new Error("Set a domain first");
  const want = txtValue(m);
  const found = [...(await lookup(txtName(m.domain))), ...(await lookup(m.domain))];
  if (!found.includes(want)) return { ok: false as const, found };
  await db().update(schema.merchants).set({ domainVerifiedAt: new Date() }).where(eq(schema.merchants.id, m.id));
  return { ok: true as const, found };
}
