import { PublicKey } from "@solana/web3.js";

import { isDevnet } from "@/lib/env";
import { clientIp, errorResponse, HttpError, rateLimit } from "@/lib/http";
import { fromUsdc } from "@/lib/money";
import { mintTestUsdc, usdcBalance } from "@/lib/solana/usdc";

// Devnet faucet for the test USDC mint, so shoppers can try a purchase. Disabled on mainnet.
export async function POST(req: Request) {
  try {
    if (!isDevnet()) throw new HttpError("Not available", 404);
    const { account } = (await req.json()) as { account?: string };
    let owner: PublicKey;
    try {
      owner = new PublicKey(account ?? "");
    } catch {
      throw new HttpError("account is not a valid Solana address");
    }
    rateLimit(`usdc:${clientIp(req)}`, 3, 3_600_000);
    rateLimit(`usdc:${owner.toBase58()}`, 2, 3_600_000);
    if ((await usdcBalance(owner)) >= fromUsdc(2000)) throw new HttpError("This wallet already has plenty of test USDC", 400);
    const sig = await mintTestUsdc(owner, fromUsdc(1000));
    return Response.json({ ok: true, amount: "1000", signature: sig });
  } catch (err) {
    return errorResponse(err);
  }
}
