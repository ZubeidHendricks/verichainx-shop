import { db, schema } from "@/db";
import { env } from "./env";

// Sends through Resend when RESEND_API_KEY is set. Every message also lands in the outbox, which
// devnet demos read to get claim codes.
export async function sendMail(to: string, subject: string, body: string) {
  let delivered = 0;
  const key = env().RESEND_API_KEY;
  if (key) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env().MAIL_FROM, to, subject, text: body }),
    });
    delivered = res.ok ? 1 : 0;
    if (!res.ok) console.warn(`[mail] resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  await db().insert(schema.outbox).values({ to, subject, body, delivered });
  return delivered === 1;
}
