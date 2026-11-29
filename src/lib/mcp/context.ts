import { DataUnavailableError, loadDashboardData } from "../datasource";
import { computeDashboard, type Computed } from "../scoring";
import type { DashboardData } from "../types";
import { isDomainPublished, isIndicatorPublic, withoutInactiveAgencies } from "../visibility";

/**
 * Everything an MCP tool needs for one call: the public slice of the
 * dashboard data and its computed scores.
 */
export interface McpContext {
  data: DashboardData;
  computed: Computed;
  /** origin of the public dashboard, no trailing slash */
  baseUrl: string;
}

const DEFAULT_BASE_URL = "https://dashboard.abiaworkspace.com";

export function publicBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || DEFAULT_BASE_URL).replace(/\/$/, "");
}

/**
 * Reduces a snapshot to what the public may see: unpublished domains and
 * indicators (and every result recorded against them) are dropped, and
 * staff-only fields — who entered a value, free-text notes, override reasons,
 * who captured a GPS fix — are blanked. Evidence files and admin-built
 * dashboards are not exposed at all.
 */
export function toPublicData(raw: DashboardData): DashboardData {
  const data = withoutInactiveAgencies(raw);
  const domainById = new Map(data.domains.map((d) => [d.id, d]));
  const indicators = data.indicators.filter((i) => isIndicatorPublic(i, domainById));
  const publicIndicatorIds = new Set(indicators.map((i) => i.id));
  return {
    ...data,
    domains: data.domains.filter((d) => isDomainPublished(d)),
    indicators,
    results: data.results
      .filter((r) => publicIndicatorIds.has(r.indicator_id))
      .map((r) => ({ ...r, notes: null, entered_by: null, override_note: null })),
    entities: data.entities.map((e) => ({ ...e, gps_captured_by: null })),
    evidence: [],
    dashboards: [],
    dashboardWidgets: [],
  };
}

/**
 * Throws `DataUnavailableError` when the database could not be read: the
 * snapshot is then empty, and a tool must report that rather than answer
 * with empty lists and null scores that read like real findings.
 */
export function buildContext(raw: DashboardData, baseUrl = publicBaseUrl()): McpContext {
  if (!raw.available) throw new DataUnavailableError();
  const data = toPublicData(raw);
  return { data, computed: computeDashboard(data), baseUrl };
}

/**
 * Each load reads the whole dataset, so it is shared for five minutes per
 * server instance: results are entered monthly or weekly, and database
 * egress is metered.
 */
const LIVE_TTL_MS = 5 * 60_000;
/** While the database is unreachable, look again this often — not on every call. */
const UNAVAILABLE_TTL_MS = 15_000;

let cached: { expires: number; value: Promise<McpContext> } | null = null;

/** Loads and scores the dataset; rejects with `DataUnavailableError` when the database cannot be read. */
export function getContext(): Promise<McpContext> {
  const now = Date.now();
  if (cached && cached.expires > now) return cached.value;
  const value = loadDashboardData().then((raw) => buildContext(raw));
  cached = { expires: now + LIVE_TTL_MS, value };
  value.then(
    () => {
      if (cached?.value === value) cached.expires = Date.now() + LIVE_TTL_MS;
    },
    () => {
      if (cached?.value === value) cached.expires = Date.now() + UNAVAILABLE_TTL_MS;
    }
  );
  return value;
}
