export type Frequency = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";
export type Direction = "higher_is_better" | "lower_is_better";
export type IndicatorScope = "state" | "entity";
/** Where an indicator's data is collected. */
export type CollectedAt = "state" | "lga" | "facility";
/**
 * How LGA or facility records combine into LGA and statewide figures.
 * `none` keeps a facility indicator out of the statewide score entirely.
 */
export type RollupMethod = "sum" | "count" | "average" | "weighted_average" | "max" | "min" | "none";
/** Comparison a record must pass to be counted by a `count` roll-up. */
export type CountOperator = "gte" | "gt" | "eq" | "lte" | "lt";
export type IndicatorValueType = "score" | "percentage" | "number";

export interface IndicatorScoreOption {
  code?: string;
  label: string;
  value: number;
}

export interface Sector {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sort_order: number;
}

export interface Lga {
  id: string;
  name: string;
  zone: string;
  population: number;
}

export interface Mda {
  id: string;
  sector_id: string;
  name: string;
  abbreviation: string;
  description: string;
  /** false = disabled: the agency and all it is responsible for are left out everywhere but Manage */
  is_active?: boolean;
  /** not_complied | in_progress | verified (migration 28); set in Manage → Agency compliance */
  compliance_status?: string | null;
  compliance_updated_at?: string | null;
  compliance_updated_by?: string | null;
}

export interface Entity {
  id: string;
  mda_id: string;
  lga_id: string;
  name: string;
  entity_type: string;
  /** Map position in decimal degrees. Both are null or absent until one is recorded. */
  latitude?: number | null;
  longitude?: number | null;
  /** Phone-captured positions only. */
  gps_accuracy_m?: number | null;
  gps_captured_at?: string | null;
  gps_captured_by?: string | null;
  /** The facility's type (facility_types, migration 21); entity_type keeps its name. */
  facility_type_id?: string | null;
  /** Property values keyed by facility_properties.key. */
  properties?: Record<string, FacilityPropertyValue>;
}

export type FacilityPropertyKind = "choice" | "number" | "yes_no" | "text";
export type FacilityPropertyValue = string | number | boolean;

/** A kind of facility in a sector, e.g. "Tertiary institution". */
export interface FacilityType {
  id: string;
  sector_id: string;
  name: string;
  description: string | null;
  sort_order: number;
}

/**
 * A detail recorded about facilities of a sector, optionally only one facility
 * type. Types may each define the same key (e.g. "ownership") with their own
 * options; breakdowns group by key.
 */
export interface FacilityProperty {
  id: string;
  sector_id: string;
  /** null = every facility type in the sector */
  facility_type_id: string | null;
  key: string;
  label: string;
  kind: FacilityPropertyKind;
  /** choice options, in display order */
  options: string[];
  help: string | null;
  is_required: boolean;
  /** splits facility figures on sector pages (choice and yes/no only) */
  is_breakdown: boolean;
  sort_order: number;
}

export interface ThematicArea {
  id: string;
  sector_id: string;
  name: string;
  description: string;
  frequency: Frequency;
  weight: number;
  /** Executive sector dashboard thematic area — at most one per sector. */
  is_sector_dashboard: boolean;
}

export interface Domain {
  id: string;
  thematic_area_id: string;
  name: string;
  description?: string | null;
  /** national comparison value, free text (e.g. "993 / 100,000 (UN MMEIG 2023)") */
  benchmark_nigeria?: string | null;
  /** official target, free text (e.g. "≤70 / 100,000") */
  benchmark_target?: string | null;
  weight: number;
  /** When false, this domain and its indicators are hidden from public views. */
  is_published?: boolean;
}

export interface Indicator {
  id: string;
  domain_id: string;
  /** Legacy: derived from collected_at (facility → entity) for older clients. */
  indicator_scope?: IndicatorScope;
  /** Legacy: always null since collection levels replaced linked indicators. */
  state_indicator_id?: string | null;
  /** Where this indicator's data is collected; defaults to state. */
  collected_at?: CollectedAt;
  /** How LGA/facility records combine; ignored for state-collected indicators. */
  rollup_method?: RollupMethod;
  count_operator?: CountOperator | null;
  count_threshold?: number | null;
  /** Score-option values that qualify for a `count` roll-up (e.g. Yes = 100). */
  count_values?: number[] | null;
  /** Per-LGA target; when unset, sum/count targets scale by LGA population. */
  lga_target_value?: number | null;
  /** Per-facility target; when unset, the state target (rates) or none (sum/count). */
  facility_target_value?: number | null;
  name: string;
  description?: string | null;
  value_type: IndicatorValueType;
  score_options?: IndicatorScoreOption[] | null;
  unit: string;
  direction: Direction;
  target_value: number | null;
  target_source: string | null;
  weight: number;
  /**
   * Reporting cadence for this indicator. Defaults to monthly; change manually
   * when the true cadence differs (weekly, quarterly, yearly, etc.).
   */
  frequency?: Frequency | null;
  /** MDA accountable for reporting this indicator (Sector Dashboard ownership). */
  responsible_mda_id?: string | null;
  /** When false, this indicator is hidden from public views. */
  is_published?: boolean;
  /** Position among the sector page's headline figures (1 first); null = not featured. */
  featured_rank?: number | null;
}

export interface TimePeriod {
  id: string;
  frequency: Frequency;
  label: string;
  start_date: string; // ISO date
  end_date: string;
}

export interface Result {
  id: string;
  indicator_id: string;
  time_period_id: string;
  entity_id: string | null; // null = statewide or LGA result
  /** set for LGA returns (entity_id is then null) */
  lga_id?: string | null;
  abia_value: number;
  nigeria_value: number | null;
  target_value: number | null; // period override; falls back to indicator.target_value
  notes?: string | null;
  /** who last entered the value (name or email) */
  entered_by?: string | null;
  /** why a statewide value overrides an LGA/facility roll-up */
  override_note?: string | null;
  updated_at?: string | null;
}

/** A statewide figure the Super Admin approved: counts while the value is unchanged. */
export interface ResultVerification {
  indicator_id: string;
  time_period_id: string;
  /** the statewide value that was approved */
  value: number;
  verified_by: string | null;
  verified_at: string | null;
}

export interface ResultEvidence {
  id: string;
  result_id: string;
  storage_path: string;
  caption: string | null;
  /** URL the webapp serves the image from: /api/evidence/<storage_path> (absolute in /api/snapshot) */
  url: string;
}

export type DashboardScope = "sector" | "lga";
export type DashboardChartType = "trend" | "bar" | "radar" | "stat" | "pie";

/** Admin-built custom dashboard displayed on a sector or LGA page. */
export interface CustomDashboard {
  id: string;
  name: string;
  description: string | null;
  scope: DashboardScope;
  sector_id: string | null;
  lga_id: string | null;
  published: boolean;
  sort_order: number;
}

/** One chart on a custom dashboard. */
export interface DashboardWidget {
  id: string;
  dashboard_id: string;
  chart_type: DashboardChartType;
  title: string | null;
  /** indicator ids plotted by this widget */
  indicator_ids: string[];
  /** grid columns occupied (1 = half width, 2 = full width) */
  span: number;
  /**
   * Stat tiles only: when true, show period-over-period change (▲/▼/steady).
   * Default false = simple value-only view.
   */
  show_change: boolean;
  position: number;
}

export interface SectorFact {
  id: string;
  sector_id: string;
  label: string;
  value: string;
  caption: string | null;
  source: string | null;
  sort_order: number;
}

/** Shown, and returned by the API, whenever the database cannot be read. */
export const DATA_UNAVAILABLE_MESSAGE =
  "The dashboard's data is temporarily unavailable. Please try again shortly.";

/** Full snapshot of dashboard data, loaded once per request. */
export interface DashboardData {
  sectors: Sector[];
  lgas: Lga[];
  mdas: Mda[];
  entities: Entity[];
  thematicAreas: ThematicArea[];
  domains: Domain[];
  indicators: Indicator[];
  timePeriods: TimePeriod[];
  results: Result[];
  /** Super Admin approvals of statewide figures (empty before migration 26). */
  verifications: ResultVerification[];
  evidence: ResultEvidence[];
  dashboards: CustomDashboard[];
  dashboardWidgets: DashboardWidget[];
  sectorFacts: SectorFact[];
  facilityTypes: FacilityType[];
  facilityProperties: FacilityProperty[];
  /**
   * false when the database could not be read: every list above is then empty
   * and pages must say the data is unavailable rather than show figures.
   */
  available: boolean;
}

/** Shown site-wide, and returned by the API and the AI connector, while figures await confirmation. */
export const PROVISIONAL_NOTICE_TITLE = "These figures are provisional.";
export const PROVISIONAL_NOTICE_BODY =
  "They were compiled from published sources and have not yet been confirmed by the responsible ministries and agencies.";
