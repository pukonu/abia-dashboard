import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeIndicatorValueType, resolveIndicatorScoreOptions } from "./indicator-input";
import { periodBoundsForDate } from "./time-period";
import type { Frequency } from "./types";

/**
 * Writing results with the service role: value checks, finding or creating
 * the reporting period, and the one-row-per-indicator-period-location upsert.
 * Shared by the Manage console (src/app/manage/actions.ts) and the publishing
 * API (src/app/api/v1/results/route.ts) so both apply the same rules.
 */

export function indicatorValueError(
  indicator: { name?: string | null; value_type?: string | null; score_options?: unknown; description?: string | null; unit?: string | null },
  value: number
): string | null {
  const valueType = normalizeIndicatorValueType({
    value_type: indicator.value_type as never,
    score_options: indicator.score_options as never,
    description: indicator.description ?? null,
    unit: indicator.unit ?? undefined,
  });
  if (valueType === "percentage" && (value < 0 || value > 100)) {
    return `${indicator.name ?? "Percentage indicator"} must be between 0 and 100.`;
  }
  if (valueType === "score") {
    const options = resolveIndicatorScoreOptions({
      score_options: indicator.score_options as never,
      description: indicator.description ?? null,
    });
    if (options?.length) {
      const allowed = new Set(options.map((option) => option.value));
      if (!allowed.has(value)) {
        return `${indicator.name ?? "Score indicator"} must use one of its configured option scores.`;
      }
    }
  }
  return null;
}

export async function ensurePeriodRow(
  admin: SupabaseClient,
  frequency: Frequency,
  isoDate: string
): Promise<{ id: string; label: string } | { error: string }> {
  const bounds = periodBoundsForDate(frequency, isoDate);
  const existing = await admin
    .from("time_periods")
    .select("id, label")
    .eq("frequency", frequency)
    .eq("start_date", bounds.startDate)
    .maybeSingle();
  if (existing.error) return { error: existing.error.message };
  if (existing.data) return { id: existing.data.id, label: existing.data.label };

  const inserted = await admin
    .from("time_periods")
    .insert({
      frequency,
      label: bounds.label,
      start_date: bounds.startDate,
      end_date: bounds.endDate,
    })
    .select("id, label")
    .single();
  if (inserted.error) {
    // Race: another writer may have created the same (frequency, start_date).
    const again = await admin
      .from("time_periods")
      .select("id, label")
      .eq("frequency", frequency)
      .eq("start_date", bounds.startDate)
      .maybeSingle();
    if (again.data) return { id: again.data.id, label: again.data.label };
    return { error: inserted.error.message };
  }
  return { id: inserted.data.id, label: inserted.data.label };
}

export interface ResultRow {
  indicator_id: string;
  time_period_id: string;
  /** set for facility records */
  entity_id: string | null;
  /** set for LGA returns */
  lga_id: string | null;
  abia_value: number;
  nigeria_value: number | null;
  target_value: number | null;
  notes: string | null;
  entered_by: string | null;
  /** required for statewide overrides of LGA/facility-collected indicators */
  override_note: string | null;
}

export async function upsertResult(
  admin: SupabaseClient,
  row: ResultRow
): Promise<{ id: string } | { error: string }> {
  // One row per indicator, period and location (statewide, LGA or facility).
  let query = admin
    .from("results")
    .select("id")
    .eq("indicator_id", row.indicator_id)
    .eq("time_period_id", row.time_period_id);
  query = row.entity_id ? query.eq("entity_id", row.entity_id) : query.is("entity_id", null);
  query = row.lga_id ? query.eq("lga_id", row.lga_id) : query.is("lga_id", null);
  const existing = await query.maybeSingle();
  if (existing.error) return { error: existing.error.message };

  if (existing.data) {
    const { error } = await admin
      .from("results")
      .update({
        abia_value: row.abia_value,
        nigeria_value: row.nigeria_value,
        target_value: row.target_value,
        notes: row.notes,
        entered_by: row.entered_by,
        override_note: row.override_note,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.data.id);
    return error ? { error: error.message } : { id: existing.data.id };
  }

  const inserted = await admin.from("results").insert(row).select("id").single();
  return inserted.error ? { error: inserted.error.message } : { id: inserted.data.id };
}
