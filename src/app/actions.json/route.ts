import { ACTIONS_CORS_HEADERS } from "@solana/actions";

// Maps the shareable item pages to their Action endpoints (§11.2).
export async function GET() {
  return Response.json(
    {
      rules: [
        { pathPattern: "/i/*", apiPath: "/api/actions/item/*" },
        { pathPattern: "/claim/*", apiPath: "/api/actions/claim/*" },
        { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
      ],
    },
    { headers: ACTIONS_CORS_HEADERS },
  );
}

export const OPTIONS = GET;
