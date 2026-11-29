import { withoutInactiveAgencies } from "./visibility";
import { cache } from "react";
import { isDatabaseConfigured, isMissingRelationError, query } from "./db";
import { normalizeCollectionFields } from "./indicator-collection";
import { normalizeIndicatorValueType, resolveIndicatorScoreOptions } from "./indicator-input";
import { DATA_UNAVAILABLE_MESSAGE } from "./types";
import type {
  CustomDashboard,
  DashboardData,
  DashboardWidget,
  FacilityProperty,
  FacilityType,
  Indicator,
  Result,
  ResultEvidence,
  SectorFact,
} from "./types";

/** Every row of a table, in a stable order. Table and column names are fixed in this file. */
function rows<T>(table: string, orderBy: string): Promise<T[]> {
  return query(`select * from "${table}" order by ${orderBy}`) as Promise<T[]>;
}

/** Rows of a table added by a later migration: empty when it does not exist yet. */
async function optionalRows<T>(table: string, orderBy: string): Promise<T[]> {
  try {
    return await rows<T>(table, orderBy);
  } catch (err) {
    if (isMissingRelationError(err)) return [];
    throw err;
  }
}

/**
 * What the loader returns when the database cannot be read: no rows at all
 * and `available: false`. Pages render their empty states under a "data is
 * temporarily unavailable" notice; nothing is ever invented in its place.
 */
function unavailableSnapshot(): DashboardData {
  return {
    sectors: [],
    lgas: [],
    mdas: [],
    entities: [],
    thematicAreas: [],
    domains: [],
    indicators: [],
    timePeriods: [],
    results: [],
    verifications: [],
    evidence: [],
    dashboards: [],
    dashboardWidgets: [],
    sectorFacts: [],
    facilityTypes: [],
    facilityProperties: [],
    available: false,
  };
}

/** Thrown by callers that cannot do anything useful without the database. */
export class DataUnavailableError extends Error {
  constructor() {
    super(DATA_UNAVAILABLE_MESSAGE);
    this.name = "DataUnavailableError";
  }
}

/** Custom dashboards and their widgets. */
async function loadCustomDashboards(): Promise<{ dashboards: CustomDashboard[]; dashboardWidgets: DashboardWidget[] }> {
  const [dashboards, widgets] = await Promise.all([
    optionalRows<CustomDashboard>("dashboards", "sort_order, id"),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    optionalRows<any>("dashboard_widgets", "position, id"),
  ]);
  return {
    dashboards,
    dashboardWidgets: widgets.map((w) => ({
      ...w,
      indicator_ids: Array.isArray(w.indicator_ids) ? w.indicator_ids.map(String) : [],
      span: w.span === 2 ? 2 : 1,
      // Missing column (pre-migration) or null → simple view
      show_change: w.show_change === true,
    })),
  };
}

async function loadSectorFacts(): Promise<SectorFact[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const facts = await optionalRows<any>("sector_facts", "sort_order, id");
  return facts.map((fact) => ({
    ...fact,
    value: String(fact.value ?? ""),
    caption: fact.caption ?? null,
    source: fact.source ?? null,
    sort_order: Number(fact.sort_order ?? 0),
  }));
}

/** Facility types and properties (migration 21); empty until it is applied. */
async function loadFacilityDefinitions(): Promise<{ facilityTypes: FacilityType[]; facilityProperties: FacilityProperty[] }> {
  const [facilityTypes, facilityProperties] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    optionalRows<any>("facility_types", "sort_order, id"),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    optionalRows<any>("facility_properties", "sort_order, id"),
  ]);
  return {
    facilityTypes: facilityTypes.map((t) => ({
      ...t,
      description: t.description ?? null,
      sort_order: Number(t.sort_order ?? 0),
    })),
    facilityProperties: facilityProperties.map((p) => ({
      ...p,
      facility_type_id: p.facility_type_id ?? null,
      options: Array.isArray(p.options) ? p.options.map(String) : [],
      help: p.help ?? null,
      is_required: Boolean(p.is_required),
      is_breakdown: Boolean(p.is_breakdown),
      sort_order: Number(p.sort_order ?? 0),
    })),
  };
}

/**
 * Loads the full dashboard snapshot from the database (schema in
 * prisma/schema.prisma, managed with Prisma migrations). The database is the
 * only source: the dashboard shows exactly what has been entered, including
 * empty states when nothing has been entered yet.
 *
 * It never throws. When the database cannot be read (not configured, down,
 * restricted, or missing its core tables) the result has `available: false`
 * and every list is empty, so callers can say so instead of showing figures.
 */
async function readDashboardData(): Promise<DashboardData> {
  if (!isDatabaseConfigured()) {
    console.error("Dashboard data unavailable: the database connection is not configured.");
    return unavailableSnapshot();
  }

  try {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const [
      sectors, lgas, mdas, entities, thematicAreas, domains, indicators, timePeriods, results, evidence,
      customDashboards, sectorFacts, facilityDefinitions, verifications,
    ] = await Promise.all([
      rows<any>("sectors", "sort_order, name"),
      rows<any>("lgas", "name"),
      rows<any>("mdas", "name"),
      rows<any>("entities", "name"),
      rows<any>("thematic_areas", "name"),
      rows<any>("domains", "name"),
      rows<Indicator>("indicators", "name, id"),
      rows<any>("time_periods", "start_date, id"),
      rows<Result>("results", "id"),
      rows<any>("result_evidence", "uploaded_at, id"),
      loadCustomDashboards(),
      loadSectorFacts(),
      loadFacilityDefinitions(),
      // Optional: the table arrives with migration 26; without it nothing is verified.
      optionalRows<any>("result_verifications", "indicator_id, time_period_id"),
    ]);
    /* eslint-enable @typescript-eslint/no-explicit-any */

    const evidenceRows: ResultEvidence[] = evidence.map((e) => ({
      id: e.id,
      result_id: e.result_id,
      storage_path: e.storage_path,
      caption: e.caption ?? null,
      // Served by this site from the private evidence store (GET /api/evidence/…).
      url: `/api/evidence/${String(e.storage_path).split("/").map(encodeURIComponent).join("/")}`,
    }));

    return {
      sectors,
      lgas,
      mdas,
      entities,
      thematicAreas: thematicAreas.map((t) => ({
        ...t,
        weight: Number(t.weight ?? 1),
        is_sector_dashboard: Boolean(t.is_sector_dashboard),
      })),
      domains: domains.map((d) => ({
        ...d,
        weight: Number(d.weight ?? 1),
        is_published: d.is_published !== false,
      })),
      indicators: indicators.map((i) => ({
        ...i,
        indicator_scope: i.indicator_scope ?? "state",
        state_indicator_id: i.state_indicator_id ?? null,
        value_type: normalizeIndicatorValueType(i),
        score_options: resolveIndicatorScoreOptions(i),
        target_value: i.target_value == null ? null : Number(i.target_value),
        weight: Number(i.weight ?? 1),
        frequency: i.frequency ?? "monthly",
        is_published: i.is_published !== false,
        featured_rank: i.featured_rank == null ? null : Number(i.featured_rank),
        ...normalizeCollectionFields(i as unknown as Record<string, unknown>),
      })),
      timePeriods,
      results: results.map((r) => ({
        ...r,
        lga_id: r.lga_id ?? null,
        abia_value: Number(r.abia_value),
        nigeria_value: r.nigeria_value == null ? null : Number(r.nigeria_value),
        target_value: r.target_value == null ? null : Number(r.target_value),
        entered_by: r.entered_by ?? null,
        override_note: r.override_note ?? null,
        updated_at: r.updated_at ?? null,
      })),
      verifications: verifications.map((v) => ({
        indicator_id: String(v.indicator_id),
        time_period_id: String(v.time_period_id),
        value: Number(v.value),
        verified_by: v.verified_by ?? null,
        verified_at: v.verified_at == null ? null : new Date(v.verified_at).toISOString(),
      })),
      evidence: evidenceRows,
      dashboards: customDashboards.dashboards,
      dashboardWidgets: customDashboards.dashboardWidgets,
      sectorFacts,
      ...facilityDefinitions,
      available: true,
    };
  } catch (err) {
    console.error("Dashboard data unavailable: the database could not be read:", err);
    return unavailableSnapshot();
  }
}

/**
 * One load per request. The root layout and the page both call
 * `loadDashboardData()`; React's request cache makes them share a single read
 * of the database instead of fetching every table twice.
 */
/**
 * Everything in the database, disabled agencies included. Only for the Manage
 * screens that list and edit the framework, so a disabled agency can still be
 * found and switched back on.
 */
export const loadFullDashboardData = cache(readDashboardData);

/**
 * The snapshot every page, report, API and the digest work from: the full
 * read without disabled agencies and what they are responsible for.
 */
export const loadDashboardData = cache(async () => withoutInactiveAgencies(await loadFullDashboardData()));

/**
 * Whether the published figures are still provisional. They are until the
 * responsible agencies have confirmed them: set DATA_STATUS=confirmed in the
 * server's environment to remove the notice (no rebuild needed). Anything else,
 * including unset, means provisional.
 */
export function isDataProvisional(): boolean {
  return (process.env.DATA_STATUS ?? "provisional").trim().toLowerCase() !== "confirmed";
}
