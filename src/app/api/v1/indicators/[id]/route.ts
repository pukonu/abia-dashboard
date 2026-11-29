import { apiError, apiJson, apiLoadError, apiOptions, publicOrigin } from "@/lib/api-http";
import { loadPublicSnapshot, publicIndicatorDetail, publicMeta } from "@/lib/public-data";

/** One published indicator: definition, full time series and LGA breakdown. */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return apiOptions();
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const snapshot = await loadPublicSnapshot();
    const indicator = publicIndicatorDetail(snapshot, id, publicOrigin(request));
    if (!indicator) {
      return apiError(404, "unknown_indicator", "There is no published indicator with that id.");
    }
    return apiJson({ ...publicMeta(snapshot), indicator }, { cache: true });
  } catch (err) {
    return apiLoadError(err, "The indicator could not be loaded.");
  }
}
