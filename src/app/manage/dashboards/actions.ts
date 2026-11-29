"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dbErrorMessage, deleteRows, insertRow, query, updateRows } from "@/lib/db";
import { canManageFramework, getManageAccess, requireSuperAdmin, SUPER_ADMIN_ONLY } from "@/lib/manage-access";
import type { DashboardChartType, DashboardScope } from "@/lib/types";

const CHART_TYPES: DashboardChartType[] = ["trend", "bar", "radar", "stat", "pie"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ------------------------------------------------------------------ */
/* Helpers (mirror manage/actions.ts patterns)                         */
/* ------------------------------------------------------------------ */

/** Custom dashboards are part of the framework: Super Admins only. */
async function requireAdmin(backTo: string): Promise<void> {
  await requireSuperAdmin(backTo);
}

async function inlineAdminError(): Promise<string | null> {
  const access = await getManageAccess();
  if (!access) return "Please sign in to manage dashboards.";
  if (!canManageFramework(access)) return SUPER_ADMIN_ONLY;
  return null;
}

/** Runs a write and returns its result or its error message, so redirects stay outside the try. */
async function attempt<T>(write: () => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await write() };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
}

function fail(backTo: string, message: string): never {
  redirect(`${backTo}?err=${encodeURIComponent(message)}`);
}

function ok(backTo: string, message: string): never {
  revalidatePath("/", "layout");
  redirect(message ? `${backTo}?msg=${encodeURIComponent(message)}` : backTo);
}

function strOrNull(v: FormDataEntryValue | null): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
}

/* ------------------------------------------------------------------ */
/* Dashboard CRUD                                                      */
/* ------------------------------------------------------------------ */

export async function createDashboard(scope: DashboardScope, formData: FormData) {
  const backTo = "/manage/dashboards";
  await requireAdmin(backTo);

  const name = strOrNull(formData.get("name"));
  const targetId = strOrNull(formData.get(scope === "sector" ? "sector_id" : "lga_id"));
  if (!name) fail(backTo, "Name is required.");
  if (!targetId) fail(backTo, scope === "sector" ? "Pick a sector." : "Pick an LGA.");

  if (!UUID.test(targetId)) fail(backTo, scope === "sector" ? "Pick a sector." : "Pick an LGA.");

  const created = await attempt(() =>
    insertRow<{ id: string }>("dashboards", {
      name,
      description: strOrNull(formData.get("description")),
      scope,
      sector_id: scope === "sector" ? targetId : null,
      lga_id: scope === "lga" ? targetId : null,
    })
  );
  if ("error" in created) fail(backTo, `Could not create dashboard: ${created.error}`);

  revalidatePath("/", "layout");
  redirect(`/manage/dashboards/${created.value.id}?msg=${encodeURIComponent("Dashboard created — add your first widget.")}`);
}

/** Partial update: only fields present in the form are written. */
export async function patchDashboard(id: string, formData: FormData) {
  const backTo = strOrNull(formData.get("_back")) ?? `/manage/dashboards/${id}`;
  await requireAdmin(backTo);

  const row: Record<string, unknown> = {};
  if (formData.has("name")) {
    const name = strOrNull(formData.get("name"));
    if (!name) fail(backTo, "Name is required.");
    row.name = name;
  }
  if (formData.has("description")) row.description = strOrNull(formData.get("description"));
  if (formData.has("published")) row.published = formData.get("published") === "true";
  if (Object.keys(row).length === 0) return;

  if (!UUID.test(id)) fail(backTo, "Unknown dashboard.");
  const saved = await attempt(() => updateRows("dashboards", row, { id }));
  if ("error" in saved) fail(backTo, `Could not save: ${saved.error}`);
  const quiet = formData.get("_quiet") === "1";
  ok(backTo, quiet ? "" : "Dashboard updated.");
}

export async function deleteDashboard(id: string) {
  const backTo = "/manage/dashboards";
  await requireAdmin(backTo);
  if (!UUID.test(id)) fail(backTo, "Unknown dashboard.");
  const removed = await attempt(() => deleteRows("dashboards", { id }));
  if ("error" in removed) fail(`/manage/dashboards/${id}`, `Could not delete: ${removed.error}`);
  ok(backTo, "Dashboard deleted.");
}

/* ------------------------------------------------------------------ */
/* Widgets (inline actions used by the drag-and-drop builder)          */
/* ------------------------------------------------------------------ */

export interface WidgetInput {
  id?: string;
  dashboard_id: string;
  chart_type: DashboardChartType;
  title: string | null;
  indicator_ids: string[];
  span: number;
  /** Stat tiles: show ▲/▼/steady. Ignored (forced false) for other chart types. */
  show_change?: boolean;
  position?: number;
}

export async function saveWidgetInline(
  input: WidgetInput
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const denied = await inlineAdminError();
  if (denied) return { ok: false, error: denied };

  if (!CHART_TYPES.includes(input.chart_type)) {
    return { ok: false, error: "Unknown chart type." };
  }
  const indicatorIds = [...new Set(input.indicator_ids.map(String))];
  if (indicatorIds.length === 0) {
    return { ok: false, error: "Select at least one indicator." };
  }
  if (input.chart_type === "radar" && indicatorIds.length < 3) {
    return { ok: false, error: "Radar charts need at least 3 indicators." };
  }
  if (input.chart_type === "pie" && indicatorIds.length < 2) {
    return { ok: false, error: "Pie charts need at least 2 indicators." };
  }

  if (!UUID.test(String(input.dashboard_id)) || !indicatorIds.every((id) => UUID.test(id))) {
    return { ok: false, error: "Unknown dashboard or indicator." };
  }
  if (input.id && !UUID.test(String(input.id))) return { ok: false, error: "Unknown widget." };

  const row = {
    dashboard_id: input.dashboard_id,
    chart_type: input.chart_type,
    title: input.title?.trim() || null,
    indicator_ids: indicatorIds,
    span: input.span === 2 ? 2 : 1,
    show_change: input.chart_type === "stat" && input.show_change === true,
  };

  if (input.id) {
    const id = input.id;
    const saved = await attempt(() => updateRows("dashboard_widgets", row, { id }));
    if ("error" in saved) return { ok: false, error: `Could not save widget: ${saved.error}` };
    revalidatePath("/", "layout");
    return { ok: true, id };
  }

  const added = await attempt(() =>
    insertRow<{ id: string }>("dashboard_widgets", { ...row, position: Number(input.position) || 0 })
  );
  if ("error" in added) return { ok: false, error: `Could not add widget: ${added.error}` };
  revalidatePath("/", "layout");
  return { ok: true, id: added.value.id };
}

export async function deleteWidgetInline(
  id: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const denied = await inlineAdminError();
  if (denied) return { ok: false, error: denied };
  if (!UUID.test(String(id))) return { ok: false, error: "Unknown widget." };
  const removed = await attempt(() => deleteRows("dashboard_widgets", { id }));
  if ("error" in removed) return { ok: false, error: `Could not delete widget: ${removed.error}` };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Persists a new widget order after drag-and-drop. */
export async function reorderWidgetsInline(
  dashboardId: string,
  orderedIds: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const denied = await inlineAdminError();
  if (denied) return { ok: false, error: denied };
  if (!UUID.test(String(dashboardId)) || !Array.isArray(orderedIds) || !orderedIds.every((id) => UUID.test(String(id)))) {
    return { ok: false, error: "Unknown dashboard or widget." };
  }
  if (orderedIds.length) {
    // One statement: every widget gets its new position, or none does.
    const saved = await attempt(() =>
      query(
        `update dashboard_widgets w set position = o.position - 1
           from unnest($2::uuid[]) with ordinality as o(id, position)
          where w.id = o.id and w.dashboard_id = $1`,
        [dashboardId, orderedIds]
      )
    );
    if ("error" in saved) return { ok: false, error: `Could not reorder widgets: ${saved.error}` };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
