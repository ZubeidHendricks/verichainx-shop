import { connection } from "next/server";

import { errorResponse } from "@/lib/http";
import { holdingsFor } from "@/lib/market/holders";
import { clearHolderSession, currentHolder } from "@/lib/session";

// The items VeriChainX holds for the signed-in shopper.
export async function GET() {
  await connection();
  try {
    const holder = await currentHolder();
    if (!holder) return Response.json({ signed_in: false, items: [] });
    return Response.json({ signed_in: true, wallet: holder.wallet, items: await holdingsFor(holder) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Signs out.
export async function DELETE() {
  await clearHolderSession();
  return Response.json({ signed_in: false });
}
