import { actionError, actionHeaders } from "@/lib/actions";
import { appUrl } from "@/lib/env";
import { clientIp, rateLimit } from "@/lib/http";
import { getClaim, prepareClaim } from "@/lib/market/claims";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";

export async function OPTIONS() {
  return new Response(null, { headers: actionHeaders });
}

// Claim Blink (§11.3): the one-time code from the order email is an action parameter.
export async function GET(_req: Request, ctx: RouteContext<"/api/actions/claim/[claimId]">) {
  const claim = await getClaim((await ctx.params).claimId);
  if (!claim) return actionError("Claim not found", 404);
  const item = await db().query.items.findFirst({ where: eq(schema.items.id, claim.itemId) });
  const done = Boolean(claim.txSig);
  const expired = claim.expiresAt < new Date();
  return Response.json(
    {
      type: "action",
      icon: item?.photos[0] ?? appUrl("/icon.png"),
      title: `Claim ${item?.title ?? "your item"}`,
      description: "Your purchase comes with an ownership NFT that proves the item is genuine and yours. Enter the code from your order email to claim it into this wallet.",
      label: "Claim NFT",
      disabled: done || expired,
      ...(done ? { error: { message: "Already claimed" } } : expired ? { error: { message: "This claim has expired" } } : {}),
      links: {
        actions: [
          {
            type: "transaction",
            label: "Claim NFT",
            href: appUrl(`/api/actions/claim/${claim.id}?code={code}`),
            parameters: [{ name: "code", label: "6-digit code from your email", required: true, pattern: "^\\d{6}$", patternDescription: "Six digits" }],
          },
        ],
      },
    },
    { headers: actionHeaders },
  );
}

export async function POST(req: Request, ctx: RouteContext<"/api/actions/claim/[claimId]">) {
  try {
    rateLimit(`claim:${clientIp(req)}`, 10);
    const body = (await req.json()) as { account?: string; data?: { code?: string } };
    const code = new URL(req.url).searchParams.get("code") ?? body.data?.code ?? "";
    const { transaction, message } = await prepareClaim((await ctx.params).claimId, body.account ?? "", code);
    return Response.json({ type: "transaction", transaction, message }, { headers: actionHeaders });
  } catch (err) {
    const status = (err as { status?: number }).status;
    return actionError(status && status < 500 ? (err as Error).message : "Could not prepare the claim", status && status < 500 ? status : 500);
  }
}
