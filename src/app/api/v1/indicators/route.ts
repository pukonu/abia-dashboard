import { apiCsv, apiError, apiJson, apiOptions, publicOrigin } from "@/lib/api-http";
import { loadPublicSnapshot, publicIndicators, publicMeta } from "@/lib/public-data";

/**
 * Every published indicator with its latest statewide figure.
 *
 *   ?sector=health        only one sector (slug)
 *   ?level=state|lga|facility   where the indicator is collected
 *   ?q=immunisation       text search in name, domain and thematic area
 *   ?format=csv           a spreadsheet instead of JSON
 */

export const dynamic = "force-dynamic";

const LEVELS = new Set(["state", "lga", "facility"]);

export function OPTIONS() {
  return apiOptions();
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const sector = url.searchParams.get("sector")?.trim().toLowerCase() || null;
  const level = url.searchParams.get("level")?.trim().toLowerCase() || null;
  const query = url.searchParams.get("q")?.trim().toLowerCase().slice(0, 100) || null;
  const format = url.searchParams.get("format")?.trim().toLowerCase() || "json";

  if (level && !LEVELS.has(level)) {
    return apiError(400, "invalid_level", "level must be one of: state, lga, facility.");
  }
  if (format !== "json" && format !== "csv") {
    return apiError(400, "invalid_format", "format must be json or csv.");
  }

  try {
    const snapshot = await loadPublicSnapshot();
    if (sector && !snapshot.data.sectors.some((s) => s.slug === sector)) {
      return apiError(404, "unknown_sector", `There is no sector with the slug "${sector}".`);
    }

    const indicators = publicIndicators(snapshot, publicOrigin(request)).filter(
      (i) =>
        (!sector || i.sector.slug === sector) &&
        (!level || i.collected_at === level) &&
        (!query || `${i.name} ${i.domain} ${i.thematic_area}`.toLowerCase().includes(query))
    );

    if (format === "csv") {
      return apiCsv(
        "abia-state-indicators.csv",
        [
          "indicator_id",
          "indicator",
          "sector",
          "thematic_area",
          "domain",
          "unit",
          "direction",
          "frequency",
          "collected_at",
          "latest_period",
          "period_start",
          "period_end",
          "latest_value",
          "nigeria_value",
          "target",
          "target_source",
          "score",
          "rating",
          "value_source",
          "responsible_mda",
          "sample_data",
          "url",
        ],
        indicators.map((i) => [
          i.id,
          i.name,
          i.sector.name,
          i.thematic_area,
          i.domain,
          i.unit,
          i.direction,
          i.frequency,
          i.collected_at,
          i.latest?.period.label,
          i.latest?.period.start_date,
          i.latest?.period.end_date,
          i.latest?.value,
          i.latest?.nigeria_value,
          i.target.value,
          i.target.source,
          i.latest?.score,
          i.rating,
          i.latest?.source,
          i.responsible_mda?.name,
          snapshot.live ? "false" : "true",
          i.url,
        ])
      );
    }

    return apiJson({ ...publicMeta(snapshot), count: indicators.length, indicators }, { cache: true });
  } catch {
    return apiError(500, "server_error", "The indicators could not be loaded.");
  }
}
