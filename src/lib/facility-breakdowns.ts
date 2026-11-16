/**
 * Splits a facility-collected indicator's figure by a facility property, e.g.
 * "Functional PHCs 52: Public 40 · Private 12".
 *
 * Each part is combined with the indicator's own roll-up method over the
 * facilities in that group, so for count and sum the parts add up to the
 * whole. Webapp-only: it reads results and entities directly and leaves the
 * shared scoring code (identical in webapp, PWA and native) untouched.
 */
import { combineValues, isFacilityCollected, rollupMethod } from "./indicator-collection";
import type { IndicatorComputed } from "./scoring";
import type { DashboardData, FacilityProperty } from "./types";

export interface BreakdownPart {
  label: string;
  value: number;
  facilities: number;
}

export interface Breakdown {
  /** the property's label, e.g. "Ownership" */
  label: string;
  parts: BreakdownPart[];
}

const NOT_RECORDED = "Not recorded";

function partLabel(property: FacilityProperty | undefined, value: unknown): string {
  if (value == null || value === "") return NOT_RECORDED;
  if (property?.kind === "yes_no") return value ? "Yes" : "No";
  return String(value);
}

/**
 * The breakdown of `ic` for one period (its latest statewide period unless
 * given), optionally only within one LGA. Uses the sector's first breakdown
 * property (by sort order) that any reporting facility has a value for.
 * Returns null when there is nothing to split.
 */
export function facilityBreakdown(
  data: DashboardData,
  ic: IndicatorComputed,
  opts: { periodId?: string | null; lgaId?: string | null } = {}
): Breakdown | null {
  const method = rollupMethod(ic.indicator);
  if (!isFacilityCollected(ic.indicator) || method === "none") return null;
  const periodId = opts.periodId ?? ic.latest?.period.id ?? null;
  if (!periodId) return null;

  const breakdownProps = data.facilityProperties
    .filter((p) => p.sector_id === ic.sector.id && p.is_breakdown)
    .sort((a, b) => a.sort_order - b.sort_order);
  if (breakdownProps.length === 0) return null;

  const entityById = new Map(data.entities.map((e) => [e.id, e]));
  const readings = data.results
    .filter((r) => r.indicator_id === ic.indicator.id && r.time_period_id === periodId && r.entity_id)
    .map((r) => ({ value: r.abia_value, entity: entityById.get(r.entity_id!) }))
    .filter((r): r is { value: number; entity: NonNullable<typeof r.entity> } => r.entity != null)
    .filter((r) => !opts.lgaId || r.entity.lga_id === opts.lgaId);
  if (readings.length === 0) return null;

  // First breakdown key that any reporting facility has a value for.
  const keys = [...new Set(breakdownProps.map((p) => p.key))];
  const key = keys.find((k) =>
    readings.some((r) => r.entity.properties?.[k] != null && r.entity.properties?.[k] !== "")
  );
  if (!key) return null;

  // The definition that applies to each facility (type-specific wins).
  const defFor = (typeId: string | null | undefined) =>
    breakdownProps.find((p) => p.key === key && p.facility_type_id != null && p.facility_type_id === typeId) ??
    breakdownProps.find((p) => p.key === key && !p.facility_type_id) ??
    breakdownProps.find((p) => p.key === key);

  const groups = new Map<string, number[]>();
  for (const r of readings) {
    const label = partLabel(defFor(r.entity.facility_type_id), r.entity.properties?.[key]);
    const list = groups.get(label) ?? [];
    list.push(r.value);
    groups.set(label, list);
  }

  // Order: the options as defined (across types), then anything else, "Not recorded" last.
  const order = new Map<string, number>();
  for (const p of breakdownProps.filter((x) => x.key === key)) {
    for (const o of p.kind === "yes_no" ? ["Yes", "No"] : p.options) if (!order.has(o)) order.set(o, order.size);
  }
  const rank = (label: string) =>
    label === NOT_RECORDED ? Number.MAX_SAFE_INTEGER : (order.get(label) ?? order.size);

  const combineMethod = method === "weighted_average" ? "average" : method;
  const parts = [...groups.entries()]
    .map(([label, values]) => ({
      label,
      value: combineValues(ic.indicator, combineMethod, values),
      facilities: values.length,
    }))
    .filter((p): p is BreakdownPart => p.value != null)
    .sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));

  if (parts.length === 0) return null;
  return { label: breakdownProps.find((p) => p.key === key)?.label ?? key, parts };
}
