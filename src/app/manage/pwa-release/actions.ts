"use server";

import { redirect } from "next/navigation";
import { dbErrorMessage, queryOne, upsertRow } from "@/lib/db";
import { nextAutoBuildId } from "@/lib/pwa-build-id";
import { requireSuperAdmin } from "@/lib/manage-access";

const PAGE = "/manage/pwa-release";

function cleanBuild(raw: FormDataEntryValue | null): string | null {
  const value = String(raw ?? "").trim();
  return value.length > 0 ? value : null;
}

function fail(message: string): never {
  redirect(`${PAGE}?err=${encodeURIComponent(message)}`);
}

function done(message: string): never {
  redirect(`${PAGE}?msg=${encodeURIComponent(message)}`);
}

/** Writes columns of the single settings row (id "default"), creating it when missing. */
async function saveConfig(changes: Record<string, unknown>): Promise<string | null> {
  try {
    await upsertRow("pwa_release_config", { id: "default", ...changes, updated_at: new Date().toISOString() }, ["id"]);
    return null;
  } catch (err) {
    return dbErrorMessage(err);
  }
}

type Current = { latest_build: string | null; message: string | null };

async function currentConfig(): Promise<{ row: Current | null } | { error: string }> {
  try {
    return { row: await queryOne<Current>("select latest_build, message from pwa_release_config where id = 'default'") };
  } catch (err) {
    return { error: dbErrorMessage(err) };
  }
}

export async function savePwaReleaseConfig(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const error = await saveConfig({
    min_client_build: cleanBuild(formData.get("min_client_build")),
    latest_build: cleanBuild(formData.get("latest_build")),
    force_reload: formData.get("force_reload") === "on",
    force_reinstall: formData.get("force_reinstall") === "on",
    message: cleanBuild(formData.get("message")),
    effective_at: new Date().toISOString(),
  });
  if (error) fail(error);
  done("PWA release settings saved.");
}

/**
 * One-click: mint the next date+increment build stamp, set it as latest/minimum,
 * and require clients to reload. No manual build ID needed.
 */
export async function publishAutoPwaUpdate(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const current = await currentConfig();
  if ("error" in current) fail(current.error);

  const buildId = nextAutoBuildId(current.row?.latest_build ?? null);
  const message =
    cleanBuild(formData.get("message")) ??
    (typeof current.row?.message === "string" && current.row.message.trim() ? current.row.message.trim() : null) ??
    "A new version of the Abia Dashboard is ready. Tap Update to reload.";

  const error = await saveConfig({
    min_client_build: buildId,
    latest_build: buildId,
    force_reload: true,
    force_reinstall: false,
    message,
    effective_at: new Date().toISOString(),
  });
  if (error) fail(error);
  done(`Update published · build ${buildId} · force reload on.`);
}

/** Convenience: require reload for anyone below the latest build stamp. */
export async function forceReloadToLatest() {
  await requireSuperAdmin(PAGE);
  const current = await currentConfig();
  if ("error" in current) fail(current.error);

  const latest = current.row?.latest_build?.trim();
  if (!latest) {
    fail("No build stamp yet — use “Publish update now” to auto-create one, or save a Latest build first.");
  }

  const error = await saveConfig({
    min_client_build: latest,
    latest_build: latest,
    force_reload: true,
    force_reinstall: false,
    effective_at: new Date().toISOString(),
  });
  if (error) fail(error);
  done(`Force reload enabled for builds older than ${latest}.`);
}

export async function clearForceFlags() {
  await requireSuperAdmin(PAGE);
  const error = await saveConfig({ force_reload: false, force_reinstall: false, min_client_build: null });
  if (error) fail(error);
  done("Force flags cleared.");
}

export async function saveMaintenanceGate(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const active = formData.get("maintenance_active") === "on";
  const message = cleanBuild(formData.get("maintenance_message"));
  if (active && !message) {
    fail("Add the message users should see before enabling maintenance mode.");
  }

  const error = await saveConfig({ maintenance_active: active, maintenance_message: active ? message : null });
  if (error) fail(error);
  done(active ? "Maintenance mode enabled." : "Maintenance mode disabled.");
}
