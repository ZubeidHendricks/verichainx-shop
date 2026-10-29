import { PublicKey } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { errorResponse, HttpError } from "@/lib/http";
import { currentMerchant } from "@/lib/session";

export async function POST(req: Request) {
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    const input = z
      .object({ name: z.string().trim().min(2).max(60).optional(), payout_wallet: z.string().optional(), categories: z.array(z.string().max(30)).max(10).optional() })
      .parse(await req.json());
    if (input.payout_wallet) {
      try {
        new PublicKey(input.payout_wallet);
      } catch {
        throw new HttpError("Payout wallet is not a valid Solana address");
      }
    }
    await db()
      .update(schema.merchants)
      .set({ ...(input.name ? { name: input.name } : {}), ...(input.payout_wallet ? { payoutWallet: input.payout_wallet } : {}), ...(input.categories ? { categories: input.categories } : {}) })
      .where(eq(schema.merchants.id, m.id));
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
