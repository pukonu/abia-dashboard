import { apiError, apiJson, apiOptions, publicOrigin } from "@/lib/api-http";
import { loadPublicSnapshot, publicMeta } from "@/lib/public-data";

/**
 * Facilities (hospitals, schools, projects …) with the ids needed to publish
 * facility-level results.
 *
 *   ?mda_id=…   only one MDA's facilities
 *   ?lga_id=…   only facilities in one LGA
 */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return apiOptions();
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mdaId = url.searchParams.get("mda_id")?.trim() || null;
  const lgaId = url.searchParams.get("lga_id")?.trim() || null;
  const origin = publicOrigin(request);

  try {
    const snapshot = await loadPublicSnapshot();
    const facilities = snapshot.data.entities
      .filter((e) => (!mdaId || e.mda_id === mdaId) && (!lgaId || e.lga_id === lgaId))
      .map((e) => ({
        id: e.id,
        name: e.name,
        type: e.entity_type || null,
        mda_id: e.mda_id,
        lga_id: e.lga_id,
        latitude: e.latitude ?? null,
        longitude: e.longitude ?? null,
        url: `${origin}/entities/${e.id}`,
      }));
    return apiJson({ ...publicMeta(snapshot), count: facilities.length, facilities }, { cache: true });
  } catch {
    return apiError(500, "server_error", "The facilities could not be loaded.");
  }
}
