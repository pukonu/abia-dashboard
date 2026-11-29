"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getServerUser, userLabel } from "@/lib/auth";
import { loadDashboardData } from "@/lib/datasource";
import { query } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/manage-access";
import { computeDashboard } from "@/lib/scoring";

const PAGE = "/manage/review";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function back(kind: "msg" | "err", message: string, sector: string): never {
  const params = new URLSearchParams({ [kind]: message });
  if (sector) params.set("sector", sector);
  redirect(`${PAGE}?${params.toString()}`);
}

function sectorOf(formData: FormData): string {
  const value = formData.get("sector");
  return typeof value === "string" && /^[a-z0-9-]{1,80}$/i.test(value) ? value : "";
}

/** "indicatorId|periodId" pairs from the form, well-formed ones only. */
function keysOf(formData: FormData): Array<{ indicatorId: string; periodId: string }> {
  return formData
    .getAll("key")
    .map((raw) => String(raw).split("|"))
    .filter((parts) => parts.length === 2 && UUID.test(parts[0]) && UUID.test(parts[1]))
    .map(([indicatorId, periodId]) => ({ indicatorId, periodId }));
}

/**
 * Approves the ticked figures. The approved value is read from the dashboard's
 * own data here, never from the form, and only an indicator's latest statewide
 * figure can be approved: that is the one every screen shows.
 */
export async function approveFigures(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const sector = sectorOf(formData);
  const keys = keysOf(formData);
  if (keys.length === 0) back("err", "Tick at least one figure to approve.", sector);

  const data = await loadDashboardData();
  if (!data.available) back("err", "The dashboard's data could not be read, so nothing was approved.", sector);
  const c = computeDashboard(data);

  const rows = keys.flatMap((key) => {
    const latest = c.indicatorById.get(key.indicatorId)?.latest;
    return latest && latest.period.id === key.periodId ? [{ ...key, value: latest.abia }] : [];
  });
  if (rows.length === 0) {
    back("err", "Those figures have changed since the page was loaded. Reload and review them again.", sector);
  }

  const user = await getServerUser();
  const approver = user ? userLabel(user) : null;
  let saveError: string | null = null;
  try {
    await query(
      `insert into result_verifications (indicator_id, time_period_id, value, verified_by, verified_at)
       select t.indicator_id, t.time_period_id, t.value, $4, now()
         from unnest($1::uuid[], $2::uuid[], $3::numeric[]) as t(indicator_id, time_period_id, value)
       on conflict (indicator_id, time_period_id)
       do update set value = excluded.value, verified_by = excluded.verified_by, verified_at = excluded.verified_at`,
      [rows.map((r) => r.indicatorId), rows.map((r) => r.periodId), rows.map((r) => r.value), approver]
    );
  } catch (err) {
    saveError = err instanceof Error ? err.message : String(err);
  }
  // back() redirects by throwing, so it is never called inside the try.
  if (saveError) back("err", `Could not save the approval: ${saveError}`, sector);

  revalidatePath("/", "layout");
  const skipped = keys.length - rows.length;
  back(
    "msg",
    `Approved ${rows.length} ${rows.length === 1 ? "figure" : "figures"}.${
      skipped > 0 ? ` ${skipped} had changed since the page was loaded and were left for review.` : ""
    }`,
    sector
  );
}

/** Takes the approval off one figure (it shows as not verified again). */
export async function withdrawApproval(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const sector = sectorOf(formData);
  const [key] = keysOf(formData);
  if (!key) back("err", "Unknown figure.", sector);

  let saveError: string | null = null;
  try {
    await query("delete from result_verifications where indicator_id = $1 and time_period_id = $2", [
      key.indicatorId,
      key.periodId,
    ]);
  } catch (err) {
    saveError = err instanceof Error ? err.message : String(err);
  }
  if (saveError) back("err", `Could not withdraw the approval: ${saveError}`, sector);

  revalidatePath("/", "layout");
  back("msg", "Approval withdrawn.", sector);
}
