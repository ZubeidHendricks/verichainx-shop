import { connection } from "next/server";

import { errorResponse, HttpError } from "@/lib/http";
import { cardsConfigured, connectLink, syncConnectedAccount } from "@/lib/market/cards";
import { currentMerchant } from "@/lib/session";

// The signed-in maker's card payment status, fresh from Stripe.
export async function GET() {
  await connection();
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    if (!cardsConfigured()) return Response.json({ configured: false, connected: false, charges_enabled: false });
    if (!m.stripeAccountId) return Response.json({ configured: true, connected: false, charges_enabled: false });
    return Response.json({ configured: true, ...(await syncConnectedAccount(m.stripeAccountId)) });
  } catch (err) {
    return errorResponse(err);
  }
}

// Where the maker goes to connect their Stripe account (or finish connecting it).
export async function POST() {
  try {
    const m = await currentMerchant();
    if (!m) throw new HttpError("Sign in first", 401);
    if (!cardsConfigured()) throw new HttpError("Card payments aren't set up yet", 503);
    return Response.json({ url: await connectLink(m) });
  } catch (err) {
    return errorResponse(err);
  }
}
