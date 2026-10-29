import { appUrl, cluster } from "@/lib/env";
import { serviceAgentPubkey } from "@/lib/market/merchants";

// Discovery for the cross-app network (§10).
export async function GET() {
  return Response.json(
    {
      v: "vcx-agent/1",
      name: "VeriChainX Sol",
      agent_endpoint: appUrl("/agent/v1/offers"),
      verify_endpoint: appUrl("/api/agent/verify-envelope"),
      chains: [cluster().caip2],
      currencies: ["USDC"],
      signature: "ed25519",
      service_agent: `${cluster().caip2}:${serviceAgentPubkey()}`,
    },
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
}
