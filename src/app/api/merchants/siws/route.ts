import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/db";
import { clientIp, errorResponse, HttpError, rateLimit } from "@/lib/http";
import { createMerchant } from "@/lib/market/merchants";
import { finishSignIn, startSignIn } from "@/lib/market/siws";
import { setMerchantSession } from "@/lib/session";

// Sign-In With Solana (§11.4). GET ?address= returns the message to sign; POST verifies it.
export async function GET(req: Request) {
  await connection();
  try {
    rateLimit(`siws:${clientIp(req)}`, 20);
    const address = new URL(req.url).searchParams.get("address") ?? "";
    try {
      return Response.json(await startSignIn(address));
    } catch {
      throw new HttpError("address is not a valid Solana address");
    }
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    rateLimit(`siws:${clientIp(req)}`, 20);
    const input = z.object({ address: z.string(), nonce: z.string(), signature: z.string() }).parse(await req.json());
    let address: string;
    try {
      address = await finishSignIn(input);
    } catch (err) {
      throw new HttpError((err as Error).message, 401);
    }
    let merchant = await db().query.merchants.findFirst({ where: eq(schema.merchants.ownerWallet, address) });
    merchant ??= await createMerchant({ name: "New merchant", ownerWallet: address, payoutWallet: address });
    await setMerchantSession(merchant.id);
    return Response.json({ merchant_id: merchant.id });
  } catch (err) {
    return errorResponse(err);
  }
}
