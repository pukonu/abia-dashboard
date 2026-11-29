import { getBearerUser, userLabel } from "@/lib/auth";
import { appError, appJson, appPreflight, isUuid } from "@/lib/app-api";
import { revalidatePath } from "next/cache";
import { queryOne } from "@/lib/db";
import { canEnterResults, loadManageAccess, resultWriteChecker } from "@/lib/manage-access";
import {
  indicatorValueError,
  loadIndicatorForWrite,
  locationError,
  periodFrequencyError,
  upsertResult,
} from "@/lib/result-store";

/**
 * Field capture from the PWA / native app: saves (upserts) one result.
 *
 * POST (Authorization: Bearer <token>)
 *   { indicatorId, timePeriodId, entityId?, lgaId?, overrideNote?, abiaValue, nigeriaValue?, notes? }
 *   → { resultId }
 *
 * The same checks as the Manage console: the user's role and MDA / LGA
 * assignments must cover the location (resultWriteChecker), the location must
 * match where the indicator is collected, the value must fit the indicator's
 * type, and the reporting period must have the indicator's frequency.
 * Evidence images follow with POST /api/results/<resultId>/evidence.
 */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return appPreflight();
}

function optionalUuid(value: unknown): string | null | undefined {
  if (value == null || value === "") return null;
  return isUuid(value) ? value : undefined;
}

function optionalNumber(value: unknown): number | null | undefined {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(request: Request) {
  const user = await getBearerUser(request).catch(() => null);
  if (!user) return appError(401, "Please sign in to save results.");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return appError(400, "Expected a JSON body.");

  const indicatorId = body.indicatorId;
  const timePeriodId = body.timePeriodId;
  const entityId = optionalUuid(body.entityId);
  const lgaId = optionalUuid(body.lgaId);
  const abiaValue = optionalNumber(body.abiaValue);
  const nigeriaValue = optionalNumber(body.nigeriaValue);
  const overrideNote = optionalText(body.overrideNote);
  const notes = optionalText(body.notes);

  if (!isUuid(indicatorId) || !isUuid(timePeriodId)) return appError(400, "Indicator and time period are required.");
  if (entityId === undefined || lgaId === undefined) return appError(400, "Invalid facility or LGA.");
  if (abiaValue == null) return appError(400, "A numeric value is required.");
  if (nigeriaValue === undefined) return appError(400, "The Nigeria value must be a number.");

  try {
    const [indicator, period] = await Promise.all([
      loadIndicatorForWrite(indicatorId),
      queryOne<{ id: string }>("select id from time_periods where id = $1", [timePeriodId]),
    ]);
    if (!indicator) return appError(404, "This indicator no longer exists. Sync and try again.");
    if (!period) return appError(404, "This reporting period no longer exists. Sync and try again.");

    const placement = locationError(indicator, { entity_id: entityId, lga_id: lgaId, override_note: overrideNote });
    if (placement) return appError(400, placement);
    const valueError = indicatorValueError(indicator, abiaValue);
    if (valueError) return appError(400, valueError);

    const access = await loadManageAccess(user.id);
    const allowed =
      canEnterResults(access) && (await resultWriteChecker(access)({ indicatorId, entityId, lgaId }));
    if (!allowed) return appError(403, "Your account is not allowed to enter results for this indicator or location.");

    const periodMismatch = await periodFrequencyError(indicatorId, timePeriodId);
    if (periodMismatch) return appError(400, periodMismatch);

    const statewide = !entityId && !lgaId;
    const saved = await upsertResult({
      indicator_id: indicatorId,
      time_period_id: timePeriodId,
      entity_id: entityId,
      lga_id: lgaId,
      abia_value: abiaValue,
      nigeria_value: nigeriaValue,
      target_value: null,
      notes,
      entered_by: userLabel(user),
      override_note: statewide ? overrideNote : null,
    });
    if ("error" in saved) return appError(500, `Could not save result: ${saved.error}`);
    revalidatePath("/", "layout");
    return appJson({ resultId: saved.id });
  } catch (err) {
    console.error("Result save failed:", err);
    return appError(500, "Could not save the result. Please try again.");
  }
}
