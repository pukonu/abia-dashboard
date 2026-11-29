"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getServerUser, userLabel } from "@/lib/auth";
import { dbErrorMessage, deleteRows, insertRow, isDatabaseConfigured, query, queryOne, updateRows } from "@/lib/db";
import { evidenceFileError } from "@/lib/evidence-storage";
import { collectedAt } from "@/lib/indicator-collection";
import { isFrequency } from "@/lib/indicator-frequency";
import {
  parseLegacyScoreOptions,
  parseScoreOptionsText,
} from "@/lib/indicator-input";
import {
  canEnterResults,
  canManageFramework,
  getManageAccess,
  RESULT_ACCESS_DENIED,
  resultWriteChecker,
  SUPER_ADMIN_ONLY,
  type ManageAccess,
  type ResultLocation,
} from "@/lib/manage-access";
import { getDataset } from "@/lib/manage-config";
import {
  ensurePeriodRow,
  indicatorValueError,
  loadIndicatorForWrite,
  loadIndicatorsForWrite,
  locationError,
  periodFrequencyError,
  storeEvidence,
  upsertResult,
  type IndicatorForWrite,
} from "@/lib/result-store";
import { isProvisionalPeriodId, provisionalStartDate } from "@/lib/time-period";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DB_NOT_CONFIGURED = "The database is not configured (RDS_DATABASE_URL) — writes are disabled.";

/** Signed in, with the database reachable — plus the caller's role. */
async function requireWriter(backTo: string): Promise<ManageAccess> {
  const access = await getManageAccess();
  if (!access) {
    redirect(`/login?next=${encodeURIComponent(backTo)}`);
  }
  if (!isDatabaseConfigured()) {
    redirect(`${backTo}?err=${encodeURIComponent(DB_NOT_CONFIGURED)}`);
  }
  return access;
}

/** Framework datasets (sectors, indicators, facilities …): Super Admins only. */
async function requireAdmin(backTo: string): Promise<void> {
  const access = await requireWriter(backTo);
  if (!canManageFramework(access)) {
    redirect(`/manage/results?err=${encodeURIComponent(SUPER_ADMIN_ONLY)}`);
  }
}

/** Result entry: any role except Guest; each result is then checked by location. */
async function requireResultWriter(
  backTo: string
): Promise<{ canWrite: (location: ResultLocation) => Promise<boolean> }> {
  const access = await requireWriter(backTo);
  if (!canEnterResults(access)) {
    redirect(`/?err=${encodeURIComponent("Your account has view-only access.")}`);
  }
  const check = resultWriteChecker(access);
  return {
    // If the lookup itself fails, refuse: never write on an unchecked permission.
    canWrite: async (location) => {
      try {
        return await check(location);
      } catch (err) {
        console.error("Could not check result access:", err instanceof Error ? err.message : err);
        return false;
      }
    },
  };
}

async function getInlineResultWriter(): Promise<{
  canWrite?: (location: ResultLocation) => Promise<boolean>;
  error?: string;
}> {
  const access = await getManageAccess();
  if (!access) {
    return { error: "Please sign in to manage data." };
  }
  if (!canEnterResults(access)) {
    return { error: "Your account has view-only access." };
  }
  if (!isDatabaseConfigured()) {
    return { error: DB_NOT_CONFIGURED };
  }
  return { canWrite: resultWriteChecker(access) };
}

/**
 * Runs a database call and returns its value or its error message. `fail()`
 * redirects by throwing, so it must never be called inside a try block; this
 * keeps the try here and the redirect at the call site.
 */
async function attempt<T>(run: () => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await run() };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
}

function fail(backTo: string, message: string): never {
  redirect(`${backTo}?err=${encodeURIComponent(message)}`);
}

function ok(backTo: string, message: string): never {
  revalidatePath("/", "layout");
  const url = message ? `${backTo}?msg=${encodeURIComponent(message)}` : backTo;
  redirect(url);
}

function numOrNull(v: FormDataEntryValue | null): number | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: FormDataEntryValue | null): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
}

/** Parses "100, 50" into [100, 50]; empty → null. */
function parseCountValues(raw: unknown): number[] | null {
  if (Array.isArray(raw)) return raw.length ? raw.map(Number) : null;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const values = raw
    .split(/[,;\s]+/)
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n));
  return values.length ? values : null;
}

/** Collection-level columns: defaults, and count settings only for count roll-ups. */
function normalizeCollectionSettings(row: Record<string, unknown>) {
  // indicator_scope / state_indicator_id are derived by a database trigger.
  delete row.indicator_scope;
  delete row.state_indicator_id;
  if ("collected_at" in row && !row.collected_at) row.collected_at = "state";
  if ("rollup_method" in row && !row.rollup_method) row.rollup_method = "average";
  if ("count_values" in row) row.count_values = parseCountValues(row.count_values);
  if ("rollup_method" in row && row.rollup_method !== "count") {
    row.count_operator = null;
    row.count_threshold = null;
    row.count_values = null;
  }
}

function normalizeIndicatorRow(backTo: string, row: Record<string, unknown>) {
  normalizeCollectionSettings(row);

  const rank = row.featured_rank;
  if (rank != null && (typeof rank !== "number" || !Number.isInteger(rank) || rank < 1 || rank > 99)) {
    fail(backTo, "Featured position must be a whole number from 1 to 99, or blank.");
  }

   const valueType = row.value_type;
   if (valueType === "score") {
    const structured =
      parseScoreOptionsText(typeof row.score_options === "string" ? row.score_options : null) ??
      parseLegacyScoreOptions(typeof row.description === "string" ? row.description : null);
    if (!structured) {
      fail(
        backTo,
        "Score-type indicators need at least two score options, e.g. 'Yes = 100' and 'No = 0'."
      );
    }
    row.score_options = structured;
  } else {
    row.score_options = null;
  }
}

function validateIndicatorValue(
  backTo: string,
  indicator: { name?: string | null; value_type?: string | null; score_options?: unknown; description?: string | null; unit?: string | null },
  value: number
) {
  const error = indicatorValueError(indicator, value);
  if (error) fail(backTo, error);
}

/**
 * Columns written by a `gps` field (the facility position widget): latitude,
 * longitude and, for a position taken from the device's GPS, its accuracy,
 * time and who took it. The capture details are kept only while the submitted
 * coordinates still equal the captured ones; typing over them clears them.
 * On an edit with no new capture, gps_captured_by is left as it was.
 */
async function gpsRowFields(backTo: string, formData: FormData): Promise<Record<string, unknown>> {
  const latitude = numOrNull(formData.get("latitude"));
  const longitude = numOrNull(formData.get("longitude"));
  if ((latitude === null) !== (longitude === null)) {
    fail(backTo, "Enter both latitude and longitude, or leave both blank.");
  }
  if (latitude !== null && (latitude < -90 || latitude > 90)) fail(backTo, "Latitude must be between -90 and 90.");
  if (longitude !== null && (longitude < -180 || longitude > 180)) {
    fail(backTo, "Longitude must be between -180 and 180.");
  }

  const capturedAt = strOrNull(formData.get("gps_captured_at"));
  const captureMatches =
    latitude !== null &&
    capturedAt !== null &&
    numOrNull(formData.get("gps_capture_lat")) === latitude &&
    numOrNull(formData.get("gps_capture_lng")) === longitude;
  if (!captureMatches) {
    return { latitude, longitude, gps_accuracy_m: null, gps_captured_at: null, gps_captured_by: null };
  }

  const row: Record<string, unknown> = {
    latitude,
    longitude,
    gps_accuracy_m: numOrNull(formData.get("gps_accuracy_m")),
    gps_captured_at: capturedAt,
  };
  if (formData.get("gps_capture_new") === "1") row.gps_captured_by = await enteredByLabel();
  return row;
}

/** A textarea of choices, one per line, as a de-duplicated array. */
function optionLines(raw: FormDataEntryValue | null): string[] {
  const text = typeof raw === "string" ? raw : "";
  return [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}

/** Checks a facility property definition before it is saved. */
function normalizeFacilityPropertyRow(backTo: string, row: Record<string, unknown>) {
  const key = typeof row.key === "string" ? row.key.trim().toLowerCase() : "";
  if (!/^[a-z][a-z0-9_]*$/.test(key)) {
    fail(backTo, "Key must start with a letter and use only lowercase letters, digits and _ (e.g. ownership).");
  }
  row.key = key;
  const kind = row.kind;
  const options = Array.isArray(row.options) ? row.options : [];
  if (kind === "choice" && options.length < 2) fail(backTo, "A choice property needs at least two choices, one per line.");
  if (kind !== "choice") row.options = [];
  if (row.is_breakdown === true && kind !== "choice" && kind !== "yes_no") {
    fail(backTo, "Only choice and yes/no properties can break down figures.");
  }
  if (!row.facility_type_id) row.facility_type_id = null;
}

/**
 * Columns written by a `facility` field: the facility type, its name in
 * entity_type (read by older clients), and the values of the properties that
 * apply to that type, checked against their definitions. Values of
 * properties that no longer apply are dropped.
 */
async function facilityRowFields(backTo: string, formData: FormData): Promise<Record<string, unknown>> {
  const typeId = strOrNull(formData.get("facility_type_id"));
  if (!typeId) return { facility_type_id: null, properties: {} };
  if (!UUID.test(typeId)) fail(backTo, "Choose a facility type from the list.");

  const typeLookup = await attempt(() =>
    queryOne<{ id: string; sector_id: string; name: string }>("select id, sector_id, name from facility_types where id = $1", [
      typeId,
    ])
  );
  if ("error" in typeLookup || !typeLookup.value) fail(backTo, "Choose a facility type from the list.");
  const type = typeLookup.value;

  const mdaId = strOrNull(formData.get("mda_id"));
  if (mdaId && UUID.test(mdaId)) {
    const mda = await attempt(() => queryOne<{ sector_id: string }>("select sector_id from mdas where id = $1", [mdaId]));
    if ("value" in mda && mda.value && mda.value.sector_id !== type.sector_id) {
      fail(backTo, "That facility type belongs to another sector than the chosen MDA.");
    }
  }

  type PropertyDef = {
    key: string;
    label: string;
    kind: string;
    options: unknown;
    is_required: boolean;
    facility_type_id: string | null;
  };
  const defsLookup = await attempt(() =>
    query<PropertyDef>(
      "select key, label, kind, options, is_required, facility_type_id from facility_properties where sector_id = $1",
      [type.sector_id]
    )
  );
  if ("error" in defsLookup) fail(backTo, `Could not load facility properties: ${defsLookup.error}`);
  const defs = defsLookup.value;

  // A type-specific definition wins over a sector-wide one with the same key.
  const byKey = new Map<string, { key: string; label: string; kind: string; options: unknown; is_required: boolean }>();
  for (const d of defs) {
    if (d.facility_type_id && d.facility_type_id !== type.id) continue;
    if (!d.facility_type_id && byKey.has(d.key)) continue;
    byKey.set(d.key, d);
  }

  const properties: Record<string, string | number | boolean> = {};
  for (const def of byKey.values()) {
    const raw = strOrNull(formData.get(`prop:${def.key}`));
    if (raw === null) {
      if (def.is_required) fail(backTo, `${def.label} is required for a ${type.name}.`);
      continue;
    }
    if (def.kind === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) fail(backTo, `${def.label} must be a number.`);
      properties[def.key] = n;
    } else if (def.kind === "yes_no") {
      properties[def.key] = raw === "yes";
    } else if (def.kind === "choice") {
      const options = Array.isArray(def.options) ? def.options.map(String) : [];
      if (!options.includes(raw)) fail(backTo, `${def.label} must be one of: ${options.join(", ")}.`);
      properties[def.key] = raw;
    } else {
      properties[def.key] = raw;
    }
  }
  return { facility_type_id: type.id, entity_type: type.name, properties };
}

/** Optional `_back` field lets detail-page forms return to the tab they came from. */
function resolveBack(formData: FormData, fallback: string): string {
  const b = strOrNull(formData.get("_back"));
  return b && b.startsWith("/manage") ? b : fallback;
}

/* ------------------------------------------------------------------ */
/* Generic dataset create / delete                                     */
/* ------------------------------------------------------------------ */

export async function createRecord(slug: string, formData: FormData) {
  const backTo = resolveBack(formData, `/manage/${slug}`);
  const spec = getDataset(slug);
  if (!spec) fail("/manage", "Unknown dataset.");
  await requireAdmin(backTo);

  const row: Record<string, unknown> = {};
  for (const field of spec.fields) {
    if (field.type === "gps") {
      Object.assign(row, await gpsRowFields(backTo, formData));
      continue;
    }
    if (field.type === "facility") {
      Object.assign(row, await facilityRowFields(backTo, formData));
      continue;
    }
    if (field.type === "options") {
      row[field.name] = optionLines(formData.get(field.name));
      continue;
    }
    if (field.type === "checkbox") {
      row[field.name] = formData.get(field.name) === "true" || formData.get(field.name) === "on";
      continue;
    }
    const raw = formData.get(field.name);
    const value = field.type === "number" ? numOrNull(raw) : strOrNull(raw);
    if (field.required && (value === null || value === "")) {
      fail(backTo, `${field.label} is required.`);
    }
    if (value !== null) row[field.name] = value;
  }
  if (slug === "indicators") normalizeIndicatorRow(backTo, row);
  if (slug === "thematic-areas") await clearOtherSectorDashboards(row, null);
  if (slug === "facility-properties") normalizeFacilityPropertyRow(backTo, row);

  const saved = await attempt(() => insertRow(spec.table, row));
  if ("error" in saved) fail(backTo, `Could not save: ${saved.error}`);
  ok(backTo, `${spec.labelSingular} saved.`);
}

export async function deleteRecord(slug: string, formData: FormData) {
  const backTo = resolveBack(formData, `/manage/${slug}`);
  const spec = getDataset(slug);
  if (!spec) fail("/manage", "Unknown dataset.");
  await requireAdmin(backTo);

  const id = strOrNull(formData.get("id"));
  if (!id || !UUID.test(id)) fail(backTo, "Missing record id.");

  const removed = await attempt(() => deleteRows(spec.table, { id }));
  if ("error" in removed) fail(backTo, `Could not delete: ${removed.error}`);
  ok(backTo, `${spec.labelSingular} deleted.`);
}

export async function updateRecord(slug: string, id: string, formData: FormData) {
  const backTo = resolveBack(formData, `/manage/${slug}/${id}`);
  const spec = getDataset(slug);
  if (!spec) fail("/manage", "Unknown dataset.");
  await requireAdmin(backTo);

  const row: Record<string, unknown> = {};
  for (const field of spec.fields) {
    if (field.type === "gps") {
      Object.assign(row, await gpsRowFields(backTo, formData));
      continue;
    }
    if (field.type === "facility") {
      Object.assign(row, await facilityRowFields(backTo, formData));
      continue;
    }
    if (field.type === "options") {
      row[field.name] = optionLines(formData.get(field.name));
      continue;
    }
    if (field.type === "checkbox") {
      row[field.name] = formData.get(field.name) === "true" || formData.get(field.name) === "on";
      continue;
    }
    const raw = formData.get(field.name);
    const value = field.type === "number" ? numOrNull(raw) : strOrNull(raw);
    if (field.required && value === null) {
      fail(backTo, `${field.label} is required.`);
    }
    row[field.name] = value;
  }
  if (slug === "indicators") normalizeIndicatorRow(backTo, row);
  if (slug === "thematic-areas") await clearOtherSectorDashboards(row, id);
  if (slug === "facility-properties") normalizeFacilityPropertyRow(backTo, row);

  if (!UUID.test(id)) fail(backTo, "Unknown record.");
  const saved = await attempt(() => updateRows(spec.table, row, { id }));
  if ("error" in saved) fail(backTo, `Could not save: ${saved.error}`);
  const quiet = formData.get("_quiet") === "1";
  ok(backTo, quiet ? "" : `${spec.labelSingular} updated.`);
}

/** Partial update — only fields present in the submitted form are written. */
export async function patchRecord(slug: string, id: string, formData: FormData) {
  const backTo = resolveBack(formData, `/manage/${slug}/${id}`);
  const spec = getDataset(slug);
  if (!spec) fail("/manage", "Unknown dataset.");
  await requireAdmin(backTo);

  const row: Record<string, unknown> = {};
  for (const field of spec.fields) {
    if (field.type === "gps") {
      if (formData.has("latitude")) Object.assign(row, await gpsRowFields(backTo, formData));
      continue;
    }
    if (field.type === "facility") {
      if (formData.has("facility_type_id")) Object.assign(row, await facilityRowFields(backTo, formData));
      continue;
    }
    if (field.type === "options") {
      if (formData.has(field.name)) row[field.name] = optionLines(formData.get(field.name));
      continue;
    }
    // Unchecked checkboxes omit the key from FormData — treat as false when the
    // field is part of a full settings form that includes the checkbox control.
    if (field.type === "checkbox") {
      if (!formData.has(field.name) && !formData.has(`_has_${field.name}`)) continue;
      row[field.name] = formData.get(field.name) === "true" || formData.get(field.name) === "on";
      continue;
    }
    if (!formData.has(field.name)) continue;
    const raw = formData.get(field.name);
    const value = field.type === "number" ? numOrNull(raw) : strOrNull(raw);
    if (field.required && (value === null || value === "")) {
      fail(backTo, `${field.label} is required.`);
    }
    row[field.name] = value;
  }

  if (Object.keys(row).length === 0) return;
  if (slug === "indicators") normalizeCollectionSettings(row);
  if (slug === "thematic-areas") await clearOtherSectorDashboards(row, id);

  if (!UUID.test(id)) fail(backTo, "Unknown record.");
  const saved = await attempt(() => updateRows(spec.table, row, { id }));
  if ("error" in saved) fail(backTo, `Could not save: ${saved.error}`);
  const quiet = formData.get("_quiet") === "1";
  ok(backTo, quiet ? "" : `${spec.labelSingular} updated.`);
}

/**
 * Enforce one sector-dashboard thematic area per sector: when marking a row,
 * clear the flag on any other thematic area in the same sector.
 */
async function clearOtherSectorDashboards(row: Record<string, unknown>, currentId: string | null) {
  if (row.is_sector_dashboard !== true) return;
  const sectorId = typeof row.sector_id === "string" ? row.sector_id : null;
  if (!sectorId || !UUID.test(sectorId)) return;

  // Best effort, as before: a failure here must not block saving the row itself.
  await attempt(() =>
    query(
      `update thematic_areas set is_sector_dashboard = false
        where sector_id = $1 and is_sector_dashboard = true and ($2::uuid is null or id <> $2::uuid)`,
      [sectorId, currentId && UUID.test(currentId) ? currentId : null]
    )
  );
}

/* ------------------------------------------------------------------ */
/* Result entry (with evidence images)                                 */
/* ------------------------------------------------------------------ */

/**
 * Ensures the chosen time period matches the indicator's reporting frequency
 * (explicit on the indicator, otherwise inherited from its thematic area).
 */
async function assertPeriodMatchesIndicatorFrequency(indicatorId: string, timePeriodId: string): Promise<string | null> {
  const checked = await attempt(() => periodFrequencyError(indicatorId, timePeriodId));
  return "error" in checked ? `Could not check the reporting period: ${checked.error}` : checked.value;
}

/**
 * Create (or reuse) a time period for a frequency + calendar date.
 * Used by daily date-picker entry and when provisional weekly/monthly slots are chosen.
 */
export async function ensureReportingPeriod(
  formData: FormData
): Promise<{ ok: true; id: string; label: string } | { ok: false; error: string }> {
  const inline = await getInlineResultWriter();
  if (!inline.canWrite) return { ok: false, error: inline.error ?? "Writes are disabled." };
  const frequencyRaw = strOrNull(formData.get("frequency"));
  const startDate = strOrNull(formData.get("start_date"));
  if (!isFrequency(frequencyRaw)) return { ok: false, error: "A valid reporting frequency is required." };
  if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return { ok: false, error: "A valid reporting date (YYYY-MM-DD) is required." };
  }
  const ensured = await ensurePeriodRow(frequencyRaw, startDate);
  if ("error" in ensured) return { ok: false, error: ensured.error };
  revalidatePath("/", "layout");
  return { ok: true, id: ensured.id, label: ensured.label };
}

async function resolveTimePeriodId(
  formData: FormData,
  indicatorId: string
): Promise<{ id: string } | { error: string }> {
  const timePeriodId = strOrNull(formData.get("time_period_id"));
  const periodStart = strOrNull(formData.get("period_start_date"));
  const periodFrequencyRaw = strOrNull(formData.get("period_frequency"));

  if (timePeriodId && isProvisionalPeriodId(timePeriodId)) {
    const start = provisionalStartDate(timePeriodId) ?? periodStart;
    if (!start || !isFrequency(periodFrequencyRaw)) {
      return { error: "Could not resolve the selected reporting period." };
    }
    const ensured = await ensurePeriodRow(periodFrequencyRaw, start);
    if ("error" in ensured) return { error: ensured.error };
    return { id: ensured.id };
  }

  if (!timePeriodId && periodStart && isFrequency(periodFrequencyRaw)) {
    const ensured = await ensurePeriodRow(periodFrequencyRaw, periodStart);
    if ("error" in ensured) return { error: ensured.error };
    return { id: ensured.id };
  }

  if (!timePeriodId) return { error: "Indicator and time period are required." };

  const mismatch = await assertPeriodMatchesIndicatorFrequency(indicatorId, timePeriodId);
  if (mismatch) return { error: mismatch };
  return { id: timePeriodId };
}

/** Name or email of the signed-in user, stamped on every saved result. */
async function enteredByLabel(): Promise<string | null> {
  const user = await getServerUser();
  return user ? userLabel(user) : null;
}

/** Loads an indicator's write rules, or the message to show when it cannot be loaded. */
async function indicatorForWrite(id: string): Promise<{ indicator: IndicatorForWrite } | { error: string }> {
  const loaded = await attempt(() => loadIndicatorForWrite(id));
  if ("error" in loaded) return { error: `Could not load indicator: ${loaded.error}` };
  if (!loaded.value) return { error: "Could not load indicator: it no longer exists." };
  return { indicator: loaded.value };
}

/**
 * Stores the evidence images of one saved result. Returns how many were
 * stored and, if one failed, why; images before the failure stay stored.
 */
async function uploadResultEvidence(
  resultId: string,
  files: File[],
  caption: string | null
): Promise<{ uploaded: number; error?: string }> {
  let uploaded = 0;
  for (const file of files) {
    const invalid = evidenceFileError(file);
    if (invalid) return { uploaded, error: invalid };
    try {
      await storeEvidence(
        resultId,
        { name: file.name || "evidence.jpg", type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
        caption
      );
    } catch (err) {
      console.error("Evidence upload failed:", err instanceof Error ? err.message : err);
      return { uploaded, error: `Result saved, but evidence upload failed: ${dbErrorMessage(err)}` };
    }
    uploaded++;
  }
  return { uploaded };
}

export async function saveResult(formData: FormData) {
  const backTo = "/manage/results";
  const { canWrite } = await requireResultWriter(backTo);

  const indicator_id = strOrNull(formData.get("indicator_id"));
  const time_period_id = strOrNull(formData.get("time_period_id"));
  const entity_id = strOrNull(formData.get("entity_id"));
  const lga_id = strOrNull(formData.get("lga_id"));
  const override_note = strOrNull(formData.get("override_note"));
  const abia_value = numOrNull(formData.get("abia_value"));
  if (!indicator_id || !time_period_id) fail(backTo, "Indicator and time period are required.");
  if (abia_value === null) fail(backTo, "Abia value is required and must be a number.");
  if (!(await canWrite({ indicatorId: indicator_id, entityId: entity_id, lgaId: lga_id }))) {
    fail(backTo, RESULT_ACCESS_DENIED);
  }

  const periodMismatch = await assertPeriodMatchesIndicatorFrequency(indicator_id, time_period_id);
  if (periodMismatch) fail(backTo, periodMismatch);

  const loaded = await indicatorForWrite(indicator_id);
  if ("error" in loaded) fail(backTo, loaded.error);
  const placement = locationError(loaded.indicator, { entity_id, lga_id, override_note });
  if (placement) fail(backTo, placement);
  validateIndicatorValue(backTo, loaded.indicator, abia_value);

  const saved = await upsertResult({
    indicator_id,
    time_period_id,
    entity_id,
    lga_id,
    abia_value,
    nigeria_value: numOrNull(formData.get("nigeria_value")),
    target_value: numOrNull(formData.get("target_value")),
    notes: strOrNull(formData.get("notes")),
    entered_by: await enteredByLabel(),
    override_note: entity_id || lga_id ? null : override_note,
  });
  if ("error" in saved) fail(backTo, `Could not save result: ${saved.error}`);

  const files = formData.getAll("evidence").filter((f): f is File => f instanceof File && f.size > 0);
  const evidence = await uploadResultEvidence(saved.id, files, strOrNull(formData.get("evidence_caption")));
  if (evidence.error) {
    revalidatePath("/", "layout");
    fail(backTo, evidence.error);
  }
  const uploaded = evidence.uploaded;

  ok(backTo, `Result saved${uploaded ? ` with ${uploaded} evidence image${uploaded === 1 ? "" : "s"}` : ""}.`);
}

export async function saveResultRow(
  formData: FormData
): Promise<{ ok: true; uploaded: number } | { ok: false; error: string }> {
  const inline = await getInlineResultWriter();
  if (!inline.canWrite) return { ok: false, error: inline.error ?? "Writes are disabled." };

  const indicator_id = strOrNull(formData.get("indicator_id"));
  const entity_id = strOrNull(formData.get("entity_id"));
  const lga_id = strOrNull(formData.get("lga_id"));
  const override_note = strOrNull(formData.get("override_note"));
  const abia_value = numOrNull(formData.get("abia_value"));
  if (!indicator_id) {
    return { ok: false, error: "Indicator and time period are required." };
  }
  if (abia_value === null) {
    return { ok: false, error: "A value is required before this row can be saved." };
  }
  const canWrite = inline.canWrite;
  const allowed = await attempt(() => canWrite({ indicatorId: indicator_id, entityId: entity_id, lgaId: lga_id }));
  if ("error" in allowed) return { ok: false, error: `Could not check your access: ${allowed.error}` };
  if (!allowed.value) {
    return { ok: false, error: RESULT_ACCESS_DENIED };
  }

  const resolvedPeriod = await resolveTimePeriodId(formData, indicator_id);
  if ("error" in resolvedPeriod) return { ok: false, error: resolvedPeriod.error };
  const time_period_id = resolvedPeriod.id;

  const loaded = await indicatorForWrite(indicator_id);
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const placement = locationError(loaded.indicator, { entity_id, lga_id, override_note });
  if (placement) return { ok: false, error: placement };
  const valueError = indicatorValueError(loaded.indicator, abia_value);
  if (valueError) return { ok: false, error: valueError };

  const saved = await upsertResult({
    indicator_id,
    time_period_id,
    entity_id,
    lga_id,
    abia_value,
    nigeria_value: numOrNull(formData.get("nigeria_value")),
    target_value: numOrNull(formData.get("target_value")),
    notes: strOrNull(formData.get("notes")),
    entered_by: await enteredByLabel(),
    override_note: entity_id || lga_id ? null : override_note,
  });
  if ("error" in saved) return { ok: false, error: `Could not save result: ${saved.error}` };

  const evidence = await uploadResultEvidence(
    saved.id,
    formData.getAll("evidence").filter((f): f is File => f instanceof File && f.size > 0),
    strOrNull(formData.get("evidence_caption"))
  );
  revalidatePath("/", "layout");
  if (evidence.error) return { ok: false, error: evidence.error };
  return { ok: true, uploaded: evidence.uploaded };
}

/**
 * Removes a statewide override so the period falls back to the LGA or
 * facility roll-up. Only LGA- and facility-collected indicators have
 * overrides; statewide values of state-collected indicators are kept.
 */
export async function clearStateOverride(formData: FormData) {
  const backTo = resolveBack(formData, "/manage/results");
  const { canWrite } = await requireResultWriter(backTo);
  const indicator_id = strOrNull(formData.get("indicator_id"));
  const time_period_id = strOrNull(formData.get("time_period_id"));
  if (!indicator_id || !time_period_id) fail(backTo, "Indicator and time period are required.");
  if (!(await canWrite({ indicatorId: indicator_id, entityId: null, lgaId: null }))) {
    fail(backTo, RESULT_ACCESS_DENIED);
  }

  if (!UUID.test(time_period_id)) fail(backTo, "Indicator and time period are required.");

  const loaded = await indicatorForWrite(indicator_id);
  if ("error" in loaded) fail(backTo, loaded.error);
  if (collectedAt(loaded.indicator as never) === "state") {
    fail(backTo, "This indicator is collected statewide — its values are not overrides.");
  }

  const cleared = await attempt(() =>
    deleteRows("results", { indicator_id, time_period_id, entity_id: null, lga_id: null })
  );
  if ("error" in cleared) fail(backTo, `Could not clear the override: ${cleared.error}`);
  ok(backTo, "Override cleared — the statewide figure now comes from the roll-up.");
}

/**
 * Batch entry from the wizard grid: one value/notes pair per indicator,
 * posted as `value_<indicatorId>` / `nigeria_<indicatorId>` / `notes_<indicatorId>`
 * / `override_<indicatorId>`.
 */
export async function saveResultsBatch(formData: FormData) {
  const backTo = "/manage/results";
  const { canWrite } = await requireResultWriter(backTo);

  const time_period_id = strOrNull(formData.get("time_period_id"));
  const entity_id = strOrNull(formData.get("entity_id"));
  const lga_id = strOrNull(formData.get("lga_id"));
  if (!time_period_id) fail(backTo, "A reporting period is required. Select when this data was captured before saving.");

  const rows: Array<{ indicatorId: string; value: number; nigeria: number | null; notes: string | null; overrideNote: string | null }> = [];
  for (const [key, raw] of formData.entries()) {
    if (!key.startsWith("value_") || typeof raw !== "string") continue;
    const indicatorId = key.slice("value_".length);
    const value = numOrNull(raw);
    if (value === null) continue;
    rows.push({
      indicatorId,
      value,
      nigeria: numOrNull(formData.get(`nigeria_${indicatorId}`)),
      notes: strOrNull(formData.get(`notes_${indicatorId}`)),
      overrideNote: strOrNull(formData.get(`override_${indicatorId}`)),
    });
  }
  if (rows.length === 0) fail(backTo, "Fill at least one indicator value before saving.");

  // Check every row before writing any, so a refused batch saves nothing.
  for (const row of rows) {
    if (!(await canWrite({ indicatorId: row.indicatorId, entityId: entity_id, lgaId: lga_id }))) {
      fail(backTo, RESULT_ACCESS_DENIED);
    }
  }

  for (const row of rows) {
    const mismatch = await assertPeriodMatchesIndicatorFrequency(row.indicatorId, time_period_id);
    if (mismatch) fail(backTo, mismatch);
  }

  const indicators = await attempt(() => loadIndicatorsForWrite(rows.map((r) => r.indicatorId)));
  if ("error" in indicators) fail(backTo, `Could not load indicators: ${indicators.error}`);
  const indicatorById = indicators.value;
  const enteredBy = await enteredByLabel();

  let saved = 0;
  let uploaded = 0;
  for (const row of rows) {
    const indicator = indicatorById.get(row.indicatorId);
    if (!indicator) fail(backTo, "One of the submitted indicators no longer exists.");
    const placement = locationError(indicator, { entity_id, lga_id, override_note: row.overrideNote });
    if (placement) fail(backTo, placement);
    validateIndicatorValue(backTo, indicator, row.value);

    const result = await upsertResult({
      indicator_id: row.indicatorId,
      time_period_id,
      entity_id,
      lga_id,
      abia_value: row.value,
      nigeria_value: row.nigeria,
      target_value: null,
      notes: row.notes,
      entered_by: enteredBy,
      override_note: entity_id || lga_id ? null : row.overrideNote,
    });
    if ("error" in result) {
      fail(backTo, `Saved ${saved} result${saved === 1 ? "" : "s"}, then failed: ${result.error}`);
    }
    saved++;
    const evidence = await uploadResultEvidence(
      result.id,
      formData.getAll(`evidence_${row.indicatorId}`).filter((f): f is File => f instanceof File && f.size > 0),
      strOrNull(formData.get(`evidence_caption_${row.indicatorId}`))
    );
    uploaded += evidence.uploaded;
    if (evidence.error) {
      revalidatePath("/", "layout");
      fail(backTo, `Saved ${saved} result${saved === 1 ? "" : "s"}. ${evidence.error}`);
    }
  }

  ok(
    backTo,
    `Saved ${saved} result${saved === 1 ? "" : "s"}${uploaded ? ` with ${uploaded} evidence image${uploaded === 1 ? "" : "s"}` : ""}.`
  );
}

/* ------------------------------------------------------------------ */
/* CSV import                                                          */
/* ------------------------------------------------------------------ */

/** Minimal CSV parser handling quoted fields, commas and CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export async function importResultsCsv(formData: FormData) {
  const backTo = "/manage/results";
  const { canWrite } = await requireResultWriter(backTo);

  const file = formData.get("csv");
  if (!(file instanceof File) || file.size === 0) fail(backTo, "Choose a CSV file to upload.");

  const rows = parseCsv(await file.text());
  if (rows.length < 2) fail(backTo, "The CSV has no data rows.");

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const required = ["indicator_id", "time_period_id", "abia_value"];
  for (const r of required) {
    if (col(r) === -1) fail(backTo, `The CSV is missing the required "${r}" column. Download the template and try again.`);
  }

  let saved = 0;
  let skipped = 0;
  const errors: string[] = [];
  const enteredBy = await enteredByLabel();
  for (const [idx, cells] of rows.slice(1).entries()) {
    const get = (name: string) => {
      const i = col(name);
      return i === -1 ? "" : (cells[i] ?? "").trim();
    };
    const abiaRaw = get("abia_value");
    if (!abiaRaw) {
      skipped++;
      continue; // template rows left blank
    }
    const abia = Number(abiaRaw);
    if (!Number.isFinite(abia)) {
      errors.push(`Row ${idx + 2}: abia_value "${abiaRaw}" is not a number`);
      continue;
    }
    const indicatorId = get("indicator_id");
    const entityId = get("entity_id") || null;
    const lgaId = get("lga_id") || null;
    const overrideNote = get("override_note") || null;
    if (!(await canWrite({ indicatorId, entityId, lgaId }))) {
      errors.push(`Row ${idx + 2}: ${RESULT_ACCESS_DENIED}`);
      continue;
    }
    const loaded = await indicatorForWrite(indicatorId);
    if ("error" in loaded) {
      errors.push(`Row ${idx + 2}: could not load indicator "${indicatorId}"`);
      continue;
    }
    const indicator = { data: loaded.indicator };
    const placement = locationError(indicator.data, { entity_id: entityId, lga_id: lgaId, override_note: overrideNote });
    if (placement) {
      errors.push(`Row ${idx + 2}: ${placement}`);
      continue;
    }
    const valueError = indicatorValueError(indicator.data, abia);
    if (valueError) {
      errors.push(`Row ${idx + 2}: ${valueError}`);
      continue;
    }

    const result = await upsertResult({
      indicator_id: indicatorId,
      time_period_id: get("time_period_id"),
      entity_id: entityId,
      lga_id: lgaId,
      abia_value: abia,
      nigeria_value: get("nigeria_value") ? Number(get("nigeria_value")) : null,
      target_value: get("target_value") ? Number(get("target_value")) : null,
      notes: get("notes") || null,
      entered_by: enteredBy,
      override_note: entityId || lgaId ? null : overrideNote,
    });
    if ("error" in result) {
      errors.push(`Row ${idx + 2}: ${result.error}`);
    } else {
      saved++;
    }
    if (errors.length >= 5) break;
  }

  if (errors.length) {
    fail(backTo, `Imported ${saved} result${saved === 1 ? "" : "s"}, but hit errors: ${errors.join("; ")}`);
  }
  ok(backTo, `Imported ${saved} result${saved === 1 ? "" : "s"} from CSV${skipped ? ` (${skipped} blank rows skipped)` : ""}.`);
}
