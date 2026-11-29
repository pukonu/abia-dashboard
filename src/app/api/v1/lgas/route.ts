import { apiError, apiJson, apiOptions, publicOrigin } from "@/lib/api-http";
import { loadPublicSnapshot, publicLgas, publicMeta } from "@/lib/public-data";

/** The 17 Local Government Areas with their composite scores and ids. */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return apiOptions();
}

export async function GET(request: Request) {
  try {
    const snapshot = await loadPublicSnapshot();
    const lgas = publicLgas(snapshot, publicOrigin(request));
    return apiJson({ ...publicMeta(snapshot), count: lgas.length, lgas }, { cache: true });
  } catch {
    return apiError(500, "server_error", "The LGAs could not be loaded.");
  }
}
