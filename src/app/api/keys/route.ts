import { z } from "zod";

import { clientIp, errorResponse, rateLimit } from "@/lib/http";
import { createApiKey, FREE_CHECKS, PRICE_PER_CHECK } from "@/lib/market/api-keys";
import { formatUsdc } from "@/lib/money";

const body = z.object({ name: z.string().trim().min(2).max(80), contact: z.string().trim().email().max(200).optional() });

// Creates a developer API key. The key is shown once; only its hash is stored.
export async function POST(req: Request) {
  try {
    rateLimit(`keys:${clientIp(req)}`, 5, 3_600_000);
    const input = body.parse(await req.json());
    const { key, row } = await createApiKey(input);
    return Response.json({
      key,
      key_prefix: row.prefix,
      free_checks_per_month: FREE_CHECKS,
      price_per_check_usdc: formatUsdc(PRICE_PER_CHECK),
      note: "Store this key now; it isn't shown again. Send it as 'Authorization: Bearer <key>'.",
    });
  } catch (err) {
    return errorResponse(err);
  }
}
