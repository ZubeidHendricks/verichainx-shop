import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { prepareTopup } from "@/lib/market/api-keys";
import { requireKey } from "@/lib/market/bearer";

const body = z.object({ amount_usdc: z.number().positive(), payer_wallet: z.string().min(32).max(44).optional() });

// Starts a USDC top-up: a Solana Pay link, and with payer_wallet a transaction for that wallet to sign.
export async function POST(req: Request) {
  try {
    rateLimit(`topup:${clientIp(req)}`, 20);
    const key = await requireKey(req);
    const { amount_usdc, payer_wallet } = body.parse(await req.json());
    return Response.json(await prepareTopup(key, payer_wallet, amount_usdc));
  } catch (err) {
    return errorResponse(err);
  }
}
