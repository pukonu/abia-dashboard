import { revalidatePath } from "next/cache";
import { authenticateApiKey } from "@/lib/api-keys";
import { apiError, apiJson, apiOptions } from "@/lib/api-http";
import { resultLocationError } from "@/lib/indicator-collection";
import { indicatorFrequency } from "@/lib/indicator-frequency";
import { canEnterResults, resultWriteChecker } from "@/lib/manage-access";
import { ensurePeriodRow, indicatorValueError, upsertResult } from "@/lib/result-store";
import { getAdminClient } from "@/lib/supabase-admin";
import { periodBoundsForDate } from "@/lib/time-period";
import type { CollectedAt, Frequency } from "@/lib/types";

/**
 * Publishing API: send results into the dashboard.
 *
 *   POST /api/v1/results            Authorization: Bearer <API key>
 *   POST /api/v1/results?dry_run=true   check everything, save nothing
 *
 *   { "results": [ { "indicator_id", "period", "value",
 *                    "lga_id"?, "facility_id"?, "nigeria_value"?,
 *                    "notes"?, "override_reason"? } ] }
 *
 * The same rules as the Manage console apply: the key's user must be allowed
 * to write at that location, the location must match where the indicator is
 * collected, and the value must fit the indicator's type. The reporting
 * period is derived from the indicator's own frequency and the date given, so
 * a result can never land in a period that scoring would ignore. Sending the
 * same indicator, period and location again updates the earlier value.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_RESULTS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ItemOutcome =
  | { index: number; status: "saved" | "valid"; indicator_id: string; period: { label: string; start_date: string; end_date: string }; result_id?: string }
  | { index: number; status: "rejected"; code: string; message: string };

/** "2026", "2026-10", "2026-Q4" or "2026-10-15" → a date inside the period. */
function periodToDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  let iso: string | null = null;
  if (/^\d{4}$/.test(text)) iso = `${text}-01-01`;
  else if (/^\d{4}-\d{2}$/.test(text)) iso = `${text}-01`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(text)) iso = text;
  else {
    const quarter = /^(\d{4})-?Q([1-4])$/i.exec(text);
    if (quarter) iso = `${quarter[1]}-${String((Number(quarter[2]) - 1) * 3 + 1).padStart(2, "0")}-01`;
  }
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return iso;
}

function optionalId(value: unknown): string | null | undefined {
  if (value == null || value === "") return null;
  return typeof value === "string" && UUID.test(value) ? value : undefined;
}

function optionalNumber(value: unknown): number | null | undefined {
  if (value == null || value === "") return null;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function optionalText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

export function OPTIONS() {
  return apiOptions();
}

export function GET() {
  return apiError(405, "method_not_allowed", "Send results with POST. To read figures, use /api/v1/indicators.");
}

export async function POST(request: Request) {
  const admin = getAdminClient();
  if (!admin) {
    return apiError(503, "publishing_not_enabled", "The publishing API is not configured on this server.");
  }

  const auth = await authenticateApiKey(request, admin);
  if (!auth.ok) return apiError(auth.status, auth.code, auth.message);
  const { caller } = auth;
  if (!canEnterResults(caller.access)) {
    return apiError(403, "not_allowed", "The account behind this API key has view-only access.");
  }

  const body = (await request.json().catch(() => null)) as { results?: unknown } | null;
  const items = body && Array.isArray(body.results) ? (body.results as unknown[]) : null;
  if (!items) {
    return apiError(400, "invalid_body", 'Send a JSON object with a "results" array.');
  }
  if (items.length === 0) return apiError(400, "empty", "The results array is empty.");
  if (items.length > MAX_RESULTS) {
    return apiError(413, "too_many_results", `Send at most ${MAX_RESULTS} results in one request.`);
  }

  const dryRun = new URL(request.url).searchParams.get("dry_run") === "true";

  // Load every referenced indicator, facility and LGA once.
  const ids = (key: string) => [
    ...new Set(
      items
        .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>)[key] : null))
        .filter((value): value is string => typeof value === "string" && UUID.test(value))
    ),
  ];
  const indicatorIds = ids("indicator_id");
  const facilityIds = ids("facility_id");
  const lgaIds = ids("lga_id");

  const [indicators, facilities, lgas] = await Promise.all([
    indicatorIds.length
      ? admin
          .from("indicators")
          .select("id, name, collected_at, indicator_scope, value_type, score_options, description, unit, frequency")
          .in("id", indicatorIds)
      : Promise.resolve({ data: [], error: null }),
    facilityIds.length
      ? admin.from("entities").select("id").in("id", facilityIds)
      : Promise.resolve({ data: [], error: null }),
    lgaIds.length ? admin.from("lgas").select("id").in("id", lgaIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (indicators.error || facilities.error || lgas.error) {
    return apiError(500, "server_error", "The request could not be checked against the dashboard's records.");
  }
  const indicatorById = new Map((indicators.data ?? []).map((row) => [row.id as string, row]));
  const knownFacilities = new Set((facilities.data ?? []).map((row) => row.id as string));
  const knownLgas = new Set((lgas.data ?? []).map((row) => row.id as string));

  const canWrite = resultWriteChecker(admin, caller.access);
  const enteredBy = `${caller.keyName} (API)`;
  const outcomes: ItemOutcome[] = [];
  let saved = 0;

  for (const [index, raw] of items.entries()) {
    const reject = (code: string, message: string) => {
      outcomes.push({ index, status: "rejected", code, message });
    };
    if (!raw || typeof raw !== "object") {
      reject("invalid_result", "Each result must be an object.");
      continue;
    }
    const item = raw as Record<string, unknown>;

    const indicatorId = typeof item.indicator_id === "string" ? item.indicator_id : "";
    const indicator = indicatorById.get(indicatorId);
    if (!indicator) {
      reject("unknown_indicator", "indicator_id does not match an indicator. List them at /api/v1/indicators.");
      continue;
    }
    if (typeof item.value !== "number" || !Number.isFinite(item.value)) {
      reject("invalid_value", "value must be a number.");
      continue;
    }
    const isoDate = periodToDate(item.period);
    if (!isoDate) {
      reject("invalid_period", 'period must look like "2026", "2026-Q4", "2026-10" or "2026-10-15".');
      continue;
    }
    const facilityId = optionalId(item.facility_id);
    const lgaId = optionalId(item.lga_id);
    if (facilityId === undefined || (facilityId && !knownFacilities.has(facilityId))) {
      reject("unknown_facility", "facility_id does not match a facility. List them at /api/v1/facilities.");
      continue;
    }
    if (lgaId === undefined || (lgaId && !knownLgas.has(lgaId))) {
      reject("unknown_lga", "lga_id does not match an LGA. List them at /api/v1/lgas.");
      continue;
    }
    const nigeriaValue = optionalNumber(item.nigeria_value);
    if (nigeriaValue === undefined) {
      reject("invalid_value", "nigeria_value must be a number when given.");
      continue;
    }
    const overrideReason = optionalText(item.override_reason, 500);

    const placement = resultLocationError(
      {
        name: indicator.name as string,
        collected_at: (indicator.collected_at ?? undefined) as CollectedAt | undefined,
        indicator_scope: (indicator.indicator_scope ?? undefined) as "state" | "entity" | undefined,
      },
      { entity_id: facilityId, lga_id: lgaId, override_note: overrideReason }
    );
    if (placement) {
      reject("wrong_location", placement.replace("Give a reason to enter", "Send override_reason to enter"));
      continue;
    }
    const valueError = indicatorValueError(indicator, item.value);
    if (valueError) {
      reject("invalid_value", valueError);
      continue;
    }
    if (!(await canWrite({ indicatorId, entityId: facilityId, lgaId }))) {
      reject("not_allowed", "This API key is not allowed to publish results for this indicator at this location.");
      continue;
    }

    const frequency = indicatorFrequency({ frequency: indicator.frequency as Frequency | null });
    const bounds = periodBoundsForDate(frequency, isoDate);
    const period = { label: bounds.label, start_date: bounds.startDate, end_date: bounds.endDate };

    if (dryRun) {
      outcomes.push({ index, status: "valid", indicator_id: indicatorId, period });
      continue;
    }

    const periodRow = await ensurePeriodRow(admin, frequency, isoDate);
    if ("error" in periodRow) {
      reject("server_error", "The reporting period could not be prepared. Try again.");
      continue;
    }
    const result = await upsertResult(admin, {
      indicator_id: indicatorId,
      time_period_id: periodRow.id,
      entity_id: facilityId,
      lga_id: lgaId,
      abia_value: item.value,
      nigeria_value: nigeriaValue,
      target_value: null,
      notes: optionalText(item.notes, 2000),
      entered_by: enteredBy,
      override_note: facilityId || lgaId ? null : overrideReason,
    });
    if ("error" in result) {
      reject("server_error", "The result could not be saved. Try again.");
      continue;
    }
    saved++;
    outcomes.push({ index, status: "saved", indicator_id: indicatorId, period, result_id: result.id });
  }

  if (saved > 0) revalidatePath("/", "layout");

  const rejected = outcomes.filter((o) => o.status === "rejected").length;
  return apiJson(
    {
      dry_run: dryRun,
      received: items.length,
      saved,
      valid: dryRun ? items.length - rejected : undefined,
      rejected,
      results: outcomes,
    },
    // Nothing accepted → 422, so a client that only checks the status still notices.
    { status: rejected === items.length ? 422 : 200 }
  );
}
