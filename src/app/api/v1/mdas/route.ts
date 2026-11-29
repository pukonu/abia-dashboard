import { apiError, apiJson, apiOptions, publicOrigin } from "@/lib/api-http";
import { loadPublicSnapshot, publicMeta } from "@/lib/public-data";

/** Ministries, departments and agencies, with their sector and ids. */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return apiOptions();
}

export async function GET(request: Request) {
  const origin = publicOrigin(request);
  try {
    const snapshot = await loadPublicSnapshot();
    const sectorById = new Map(snapshot.data.sectors.map((s) => [s.id, s]));
    const mdas = snapshot.data.mdas.map((mda) => {
      const sector = sectorById.get(mda.sector_id);
      return {
        id: mda.id,
        name: mda.name,
        abbreviation: mda.abbreviation || null,
        sector: sector ? { slug: sector.slug, name: sector.name } : null,
        url: `${origin}/mdas/${mda.id}`,
      };
    });
    return apiJson({ ...publicMeta(snapshot), count: mdas.length, mdas }, { cache: true });
  } catch {
    return apiError(500, "server_error", "The MDAs could not be loaded.");
  }
}
