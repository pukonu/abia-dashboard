import { apiJson, apiLoadError, apiOptions, publicOrigin } from "@/lib/api-http";
import { loadPublicSnapshot, publicMeta, publicSectors, publicState } from "@/lib/public-data";

/** The state composite score and every sector's score. */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return apiOptions();
}

export async function GET(request: Request) {
  try {
    const snapshot = await loadPublicSnapshot();
    return apiJson(
      {
        ...publicMeta(snapshot),
        state: publicState(snapshot),
        sectors: publicSectors(snapshot, publicOrigin(request)),
      },
      { cache: true }
    );
  } catch (err) {
    return apiLoadError(err, "The sector scores could not be loaded.");
  }
}
