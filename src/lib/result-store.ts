import type { PoolClient } from "pg";
import { getPool, insertRow, query, queryOne } from "./db";
import { evidenceFileError, evidenceUrl, newEvidencePath, saveEvidenceFile } from "./evidence-storage";
import { resultLocationError } from "./indicator-collection";
import { isFrequency } from "./indicator-frequency";
import { normalizeIndicatorValueType, resolveIndicatorScoreOptions } from "./indicator-input";
import { periodBoundsForDate } from "./time-period";
import type { CollectedAt, Frequency } from "./types";

/**
 * Writing results: value and location checks, the reporting period (matching
 * the indicator's frequency, created on demand), the
 * one-row-per-indicator-period-location upsert, and evidence photos.
 *
 * Shared by the Manage console (src/app/manage/actions.ts), the publishing API
 * (src/app/api/v1/results) and the phone apps' API (src/app/api/results), so
 * all three apply the same rules. Who may write where is decided separately,
 * by `resultWriteChecker` in manage-access.ts.
 */

type Queryable = Pick<PoolClient, "query">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/* ------------------------------------------------------------------ */
/* Indicators                                                          */
/* ------------------------------------------------------------------ */

export type IndicatorForWrite = {
  id: string;
  name: string | null;
  collected_at: string | null;
  indicator_scope: string | null;
  value_type: string | null;
  score_options: unknown;
  description: string | null;
  unit: string | null;
  frequency: string | null;
};

const INDICATOR_COLUMNS =
  "id, name, collected_at, indicator_scope, value_type, score_options, description, unit, frequency";

export async function loadIndicatorForWrite(id: string): Promise<IndicatorForWrite | null> {
  if (!UUID.test(id)) return null;
  return queryOne<IndicatorForWrite>(`select ${INDICATOR_COLUMNS} from indicators where id = $1`, [id]);
}

export async function loadIndicatorsForWrite(ids: string[]): Promise<Map<string, IndicatorForWrite>> {
  const valid = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (!valid.length) return new Map();
  const rows = await query<IndicatorForWrite>(
    `select ${INDICATOR_COLUMNS} from indicators where id = any($1::uuid[])`,
    [valid]
  );
  return new Map(rows.map((row) => [row.id, row]));
}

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

/** Shared location rule (state / LGA / facility, overrides need a reason). */
export function locationError(
  indicator: { name?: string | null; collected_at?: string | null; indicator_scope?: string | null },
  location: { entity_id: string | null; lga_id: string | null; override_note: string | null }
): string | null {
  return resultLocationError(
    {
      name: indicator.name ?? "This indicator",
      collected_at: (indicator.collected_at ?? undefined) as CollectedAt | undefined,
      indicator_scope: (indicator.indicator_scope ?? undefined) as "state" | "entity" | undefined,
    },
    location
  );
}

/* ------------------------------------------------------------------ */
/* Reporting periods                                                   */
/* ------------------------------------------------------------------ */

/**
 * Ensures the chosen time period matches the indicator's reporting frequency
 * (explicit on the indicator, otherwise inherited from its thematic area,
 * otherwise monthly). Returns the message to show, or null when it matches.
 */
export async function periodFrequencyError(indicatorId: string, timePeriodId: string): Promise<string | null> {
  if (!UUID.test(indicatorId)) return "Could not load indicator: it no longer exists.";
  if (!UUID.test(timePeriodId)) return "Could not load time period: it no longer exists.";
  const [indicator, period] = await Promise.all([
    queryOne<{ frequency: string | null; thematic_frequency: string | null }>(
      `select i.frequency, t.frequency as thematic_frequency
         from indicators i
         left join domains d on d.id = i.domain_id
         left join thematic_areas t on t.id = d.thematic_area_id
        where i.id = $1`,
      [indicatorId]
    ),
    queryOne<{ frequency: string; label: string }>("select frequency, label from time_periods where id = $1", [
      timePeriodId,
    ]),
  ]);
  if (!indicator) return "Could not load indicator: it no longer exists.";
  if (!period) return "Could not load time period: it no longer exists.";

  const expected = isFrequency(indicator.frequency)
    ? indicator.frequency
    : isFrequency(indicator.thematic_frequency)
      ? indicator.thematic_frequency
      : "monthly";
  if (period.frequency !== expected) {
    return `Pick a ${expected} period for this indicator (selected “${period.label}” is ${period.frequency}).`;
  }
  return null;
}

/** Finds the time period for a frequency and a date inside it, creating it when missing. */
export async function ensurePeriodRow(
  frequency: Frequency,
  isoDate: string
): Promise<{ id: string; label: string } | { error: string }> {
  try {
    const bounds = periodBoundsForDate(frequency, isoDate);
    const find = () =>
      queryOne<{ id: string; label: string }>(
        "select id, label from time_periods where frequency = $1 and start_date = $2 order by id limit 1",
        [frequency, bounds.startDate]
      );
    const existing = await find();
    if (existing) return existing;

    try {
      const inserted = await queryOne<{ id: string; label: string }>(
        `insert into time_periods (frequency, label, start_date, end_date)
         values ($1, $2, $3, $4) returning id, label`,
        [frequency, bounds.label, bounds.startDate, bounds.endDate]
      );
      return inserted!;
    } catch (err) {
      // Race: another writer may have created the same (frequency, start_date).
      const again = await find();
      if (again) return again;
      return { error: errorMessage(err) };
    }
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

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

/** One row per indicator, period and location (statewide, LGA or facility). */
export async function upsertResult(
  row: ResultRow,
  db: Queryable = getPool()
): Promise<{ id: string } | { error: string }> {
  for (const id of [row.indicator_id, row.time_period_id, row.entity_id, row.lga_id]) {
    if (id !== null && !UUID.test(id)) return { error: `"${id}" is not a valid id.` };
  }
  try {
    const existing = await queryOne<{ id: string }>(
      `select id from results
        where indicator_id = $1 and time_period_id = $2
          and entity_id is not distinct from $3::uuid and lga_id is not distinct from $4::uuid
        order by id limit 1`,
      [row.indicator_id, row.time_period_id, row.entity_id, row.lga_id],
      db
    );
    if (existing) {
      await query(
        `update results
            set abia_value = $2, nigeria_value = $3, target_value = $4, notes = $5,
                entered_by = $6, override_note = $7, updated_at = now()
          where id = $1`,
        [existing.id, row.abia_value, row.nigeria_value, row.target_value, row.notes, row.entered_by, row.override_note],
        db
      );
      return { id: existing.id };
    }
    const inserted = await insertRow<{ id: string }>("results", { ...row }, db);
    return { id: inserted.id };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/* ------------------------------------------------------------------ */
/* Evidence                                                            */
/* ------------------------------------------------------------------ */

export type StoredEvidence = { id: string; result_id: string; storage_path: string; caption: string | null; url: string };

/**
 * Stores one evidence image (S3, or local disk in development) and records it
 * against the result. Throws when the file is not an acceptable image or the
 * store refuses it.
 */
export async function storeEvidence(
  resultId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  caption: string | null
): Promise<StoredEvidence> {
  const invalid = evidenceFileError({ name: file.name, type: file.type, size: file.bytes.byteLength });
  if (invalid) throw new Error(invalid);
  const storagePath = newEvidencePath(resultId, file.name, file.type);
  await saveEvidenceFile(storagePath, file.bytes);
  const row = await insertRow<Omit<StoredEvidence, "url">>("result_evidence", {
    result_id: resultId,
    storage_path: storagePath,
    caption,
  });
  return { id: row.id, result_id: row.result_id, storage_path: row.storage_path, caption: row.caption, url: evidenceUrl(row.storage_path) };
}
