import { cache } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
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

/** Fetch every row of a table, paging past Supabase's 1,000-row response cap. */
async function fetchAll<T>(
  supabase: SupabaseClient,
  table: string,
  orderBy: string
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order(orderBy)
      .range(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < pageSize) break;
  }
  return { data: rows, error: null };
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

function isMissingTableError(message: string): boolean {
  return (
    message.includes("schema cache") ||
    message.includes("Could not find the table") ||
    message.includes("does not exist")
  );
}

/**
 * Loads custom dashboards and their widgets, tolerating databases that
 * have not run the dashboards migration yet (returns empty lists).
 */
async function loadCustomDashboards(
  supabase: SupabaseClient
): Promise<{ dashboards: CustomDashboard[]; dashboardWidgets: DashboardWidget[] }> {
  const [dashboards, widgets] = await Promise.all([
    supabase.from("dashboards").select("*").order("sort_order"),
    supabase.from("dashboard_widgets").select("*").order("position"),
  ]);
  const missing =
    (dashboards.error && isMissingTableError(dashboards.error.message)) ||
    (widgets.error && isMissingTableError(widgets.error.message));
  if (missing) return { dashboards: [], dashboardWidgets: [] };
  if (dashboards.error) throw new Error(`Supabase query failed for dashboards: ${dashboards.error.message}`);
  if (widgets.error) throw new Error(`Supabase query failed for dashboard_widgets: ${widgets.error.message}`);
  return {
    dashboards: dashboards.data ?? [],
    dashboardWidgets: (widgets.data ?? []).map((w) => ({
      ...w,
      indicator_ids: Array.isArray(w.indicator_ids)
        ? w.indicator_ids.map(String)
        : [],
      span: w.span === 2 ? 2 : 1,
      // Missing column (pre-migration) or null → simple view
      show_change: w.show_change === true,
    })),
  };
}

async function loadSectorFacts(supabase: SupabaseClient): Promise<SectorFact[]> {
  const facts = await supabase.from("sector_facts").select("*").order("sort_order");
  if (facts.error) {
    if (isMissingTableError(facts.error.message)) return [];
    throw new Error(`Supabase query failed for sector_facts: ${facts.error.message}`);
  }
  return (facts.data ?? []).map((fact) => ({
    ...fact,
    value: String(fact.value ?? ""),
    caption: fact.caption ?? null,
    source: fact.source ?? null,
    sort_order: Number(fact.sort_order ?? 0),
  }));
}

/** Facility types and properties (migration 21); empty until it is applied. */
async function loadFacilityDefinitions(
  supabase: SupabaseClient
): Promise<{ facilityTypes: FacilityType[]; facilityProperties: FacilityProperty[] }> {
  const [types, props] = await Promise.all([
    supabase.from("facility_types").select("*").order("sort_order"),
    supabase.from("facility_properties").select("*").order("sort_order"),
  ]);
  for (const res of [types, props]) {
    if (res.error) {
      if (isMissingTableError(res.error.message)) return { facilityTypes: [], facilityProperties: [] };
      throw new Error(`Supabase query failed for facility definitions: ${res.error.message}`);
    }
  }
  return {
    facilityTypes: (types.data ?? []).map((t) => ({
      ...t,
      description: t.description ?? null,
      sort_order: Number(t.sort_order ?? 0),
    })),
    facilityProperties: (props.data ?? []).map((p) => ({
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
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    console.error("Dashboard data unavailable: the database credentials are not configured.");
    return unavailableSnapshot();
  }
  const bucket = process.env.NEXT_PUBLIC_EVIDENCE_BUCKET || "evidence";

  try {
    const supabase = createClient(url, key);
    const [
      sectors, lgas, mdas, entities, thematicAreas,
      domains, indicators, timePeriods, results, evidence,
    ] = await Promise.all([
      supabase.from("sectors").select("*").order("sort_order"),
      supabase.from("lgas").select("*").order("name"),
      supabase.from("mdas").select("*").order("name"),
      supabase.from("entities").select("*").order("name"),
      supabase.from("thematic_areas").select("*").order("name"),
      supabase.from("domains").select("*").order("name"),
      fetchAll<Indicator>(supabase, "indicators", "name"),
      supabase.from("time_periods").select("*").order("start_date"),
      fetchAll<Result>(supabase, "results", "id"),
      supabase.from("result_evidence").select("*"),
    ]);
    const customDashboards = await loadCustomDashboards(supabase);
    const sectorFacts = await loadSectorFacts(supabase);
    const facilityDefinitions = await loadFacilityDefinitions(supabase);

    const tables = { sectors, lgas, mdas, entities, thematicAreas, domains, indicators, timePeriods, results, evidence };
    for (const [name, res] of Object.entries(tables)) {
      if (res.error) throw new Error(`Supabase query failed for ${name}: ${res.error.message}`);
    }

    const evidenceRows: ResultEvidence[] = (evidence.data ?? []).map((e) => ({
      id: e.id,
      result_id: e.result_id,
      storage_path: e.storage_path,
      caption: e.caption ?? null,
      url: `${url}/storage/v1/object/public/${bucket}/${e.storage_path}`,
    }));

    return {
      sectors: sectors.data ?? [],
      lgas: lgas.data ?? [],
      mdas: mdas.data ?? [],
      entities: entities.data ?? [],
      thematicAreas: (thematicAreas.data ?? []).map((t) => ({
        ...t,
        weight: Number(t.weight ?? 1),
        is_sector_dashboard: Boolean(t.is_sector_dashboard),
      })),
      domains: (domains.data ?? []).map((d) => ({
        ...d,
        weight: Number(d.weight ?? 1),
        is_published: d.is_published !== false,
      })),
      indicators: (indicators.data ?? []).map((i) => ({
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
      timePeriods: timePeriods.data ?? [],
      results: (results.data ?? []).map((r) => ({
        ...r,
        lga_id: r.lga_id ?? null,
        abia_value: Number(r.abia_value),
        nigeria_value: r.nigeria_value == null ? null : Number(r.nigeria_value),
        target_value: r.target_value == null ? null : Number(r.target_value),
        entered_by: r.entered_by ?? null,
        override_note: r.override_note ?? null,
        updated_at: r.updated_at ?? null,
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
export const loadDashboardData = cache(readDashboardData);
