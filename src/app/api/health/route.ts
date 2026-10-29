import { connection as nextConnection } from "next/server";

import { anchoringKey, cluster, env, feePayer, settlementKey } from "@/lib/env";
import { modelChain } from "@/lib/ai/models";
import { connection } from "@/lib/solana/connection";

// Deploy check: cluster, RPC reachability, service keys' addresses and balances, and configuration.
export async function GET() {
  await nextConnection();
  try {
    const conn = connection();
    const [slot, feeBal, anchorBal] = await Promise.all([
      conn.getSlot(),
      conn.getBalance(feePayer().publicKey),
      conn.getBalance(anchoringKey().publicKey),
    ]);
    return Response.json({
      ok: true,
      cluster: cluster().name,
      chain: cluster().caip2,
      slot,
      keys: {
        feePayer: { address: feePayer().publicKey.toBase58(), lamports: feeBal },
        settlement: { address: settlementKey().publicKey.toBase58() },
        anchoring: { address: anchoringKey().publicKey.toBase58(), lamports: anchorBal },
        treasury: { address: env().TREASURY_PUBKEY },
      },
      usdcMint: env().USDC_MINT ?? cluster().usdcMint ?? null,
      ai: { agent: modelChain("agent"), vision: modelChain("vision"), engine: env().AGENT_ENGINE },
      storage: env().BLOB_READ_WRITE_TOKEN ? "vercel-blob" : "local",
    });
  } catch (err) {
    return Response.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
