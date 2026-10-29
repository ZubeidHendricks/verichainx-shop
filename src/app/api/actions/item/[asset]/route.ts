import { actionError, actionHeaders, offerAction, offerForAsset } from "@/lib/actions";
import { appUrl } from "@/lib/env";

export async function OPTIONS() {
  return new Response(null, { headers: actionHeaders });
}

// /i/<asset> unfurls here through actions.json: the item's current offer as a Blink.
export async function GET(_req: Request, ctx: RouteContext<"/api/actions/item/[asset]">) {
  const { asset } = await ctx.params;
  const offer = await offerForAsset(asset);
  if (!offer) {
    return Response.json(
      {
        type: "action",
        icon: appUrl("/icon.png"),
        title: "Not for sale right now",
        description: `This item's ownership and origin record can still be checked at ${appUrl(`/i/${asset}`)}.`,
        label: "Not for sale",
        disabled: true,
      },
      { headers: actionHeaders },
    );
  }
  return Response.json(await offerAction(offer), { headers: actionHeaders });
}

export async function POST() {
  return actionError("Use the offer's action link", 400);
}
