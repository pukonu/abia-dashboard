import { API_VERSION, apiJson, apiOptions, publicOrigin } from "@/lib/api-http";

/** Index of the public API: where everything is. */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return apiOptions();
}

export function GET(request: Request) {
  const origin = publicOrigin(request);
  const base = `${origin}/api/${API_VERSION}`;
  return apiJson(
    {
      name: "Abia State Dashboard API",
      version: API_VERSION,
      documentation: `${origin}/developer`,
      read: {
        state_and_sectors: `${base}/sectors`,
        indicators: `${base}/indicators`,
        indicators_csv: `${base}/indicators?format=csv`,
        indicator: `${base}/indicators/{id}`,
        lgas: `${base}/lgas`,
        mdas: `${base}/mdas`,
        facilities: `${base}/facilities`,
      },
      publish: {
        results: `${base}/results`,
        authentication: "Authorization: Bearer <API key>",
      },
    },
    { cache: true }
  );
}
