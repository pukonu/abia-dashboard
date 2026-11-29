import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "./supabase-admin";
import { getServerUser } from "./supabase-auth";

export type ManageRole = "super_admin" | "data_analyst" | "mda_admin" | "lga_officer" | "guest";

export const MANAGE_ROLE_OPTIONS: Array<{ value: ManageRole; label: string; hint: string }> = [
  { value: "super_admin", label: "Super admin", hint: "Everything, including users and settings" },
  { value: "data_analyst", label: "Data analyst", hint: "Enter any result, statewide overrides included" },
  { value: "mda_admin", label: "MDA admin", hint: "Results for their MDAs' facilities and indicators" },
  { value: "lga_officer", label: "LGA officer", hint: "LGA returns and facility results in their LGAs" },
  { value: "guest", label: "Guest", hint: "View only" },
];

export type ManageAccess = {
  userId: string;
  role: ManageRole;
  mdaIds: string[];
  lgaIds: string[];
};

/** Role and MDA / LGA assignments of one user, read with the service role. */
export async function loadManageAccess(admin: SupabaseClient, userId: string): Promise<ManageAccess> {
  const [{ data: roleRow }, { data: assignments }, { data: lgaAssignments }] = await Promise.all([
    admin.from("manage_user_roles").select("role").eq("user_id", userId).maybeSingle(),
    admin.from("manage_user_mdas").select("mda_id").eq("user_id", userId),
    // manage_user_lgas arrives with migration 18; older databases return an error → no LGAs.
    admin.from("manage_user_lgas").select("lga_id").eq("user_id", userId),
  ]);

  return {
    userId,
    role: (roleRow?.role as ManageRole | undefined) ?? "guest",
    mdaIds: (assignments ?? []).map((assignment) => assignment.mda_id),
    lgaIds: (lgaAssignments ?? []).map((assignment) => assignment.lga_id),
  };
}

export async function getManageAccess(): Promise<ManageAccess | null> {
  const user = await getServerUser();
  if (!user) return null;
  const admin = getAdminClient();
  if (!admin) return { userId: user.id, role: "guest", mdaIds: [], lgaIds: [] };
  return loadManageAccess(admin, user.id);
}

export async function requireSuperAdmin(backTo = "/manage"): Promise<ManageAccess> {
  const access = await getManageAccess();
  if (!access) redirect(`/login?next=${encodeURIComponent(backTo)}`);
  if (access.role !== "super_admin") redirect("/manage/results?err=You do not have access to that area.");
  return access;
}

export async function requireResultEntryAccess(backTo = "/manage/results"): Promise<ManageAccess> {
  const access = await getManageAccess();
  if (!access) redirect(`/login?next=${encodeURIComponent(backTo)}`);
  if (access.role === "guest") redirect("/?err=Your account has view-only access.");
  return access;
}

/** Framework, dashboards, users and settings are for Super Admins only. */
export function canManageFramework(access: ManageAccess): boolean {
  return access.role === "super_admin";
}

/** Every role except Guest may enter some results; which ones is decided per result. */
export function canEnterResults(access: ManageAccess): boolean {
  return access.role !== "guest";
}

export type ResultLocation = {
  indicatorId: string;
  entityId: string | null;
  lgaId: string | null;
};

/**
 * Builds a per-request check of whether this user may write a result at a
 * location. It applies the same rule as the database's `can_write_result`
 * (migration 18), which governs the PWA and native app; the webapp writes with
 * the service role, so it has to apply the rule itself:
 *
 *   super_admin, data_analyst  any result
 *   mda_admin                  facilities of their MDAs; otherwise indicators
 *                              their MDAs are responsible for
 *   lga_officer                returns for their LGAs and facilities inside them
 *   guest                      nothing
 *
 * Lookups are cached, so one checker can vet a whole batch or CSV import.
 */
export function resultWriteChecker(
  admin: SupabaseClient,
  access: ManageAccess
): (location: ResultLocation) => Promise<boolean> {
  const entities = new Map<string, Promise<{ mda_id: string; lga_id: string } | null>>();
  const indicatorMdas = new Map<string, Promise<string | null>>();

  const entityOf = (id: string) => {
    let hit = entities.get(id);
    if (!hit) {
      hit = Promise.resolve(admin.from("entities").select("mda_id, lga_id").eq("id", id).maybeSingle()).then(
        ({ data }) => (data as { mda_id: string; lga_id: string } | null) ?? null
      );
      entities.set(id, hit);
    }
    return hit;
  };
  const responsibleMdaOf = (id: string) => {
    let hit = indicatorMdas.get(id);
    if (!hit) {
      hit = Promise.resolve(admin.from("indicators").select("responsible_mda_id").eq("id", id).maybeSingle()).then(
        ({ data }) => (data?.responsible_mda_id as string | null | undefined) ?? null
      );
      indicatorMdas.set(id, hit);
    }
    return hit;
  };

  return async ({ indicatorId, entityId, lgaId }) => {
    if (access.role === "super_admin" || access.role === "data_analyst") return true;
    if (access.role === "mda_admin") {
      if (entityId) {
        const entity = await entityOf(entityId);
        return Boolean(entity && access.mdaIds.includes(entity.mda_id));
      }
      const mdaId = await responsibleMdaOf(indicatorId);
      return Boolean(mdaId && access.mdaIds.includes(mdaId));
    }
    if (access.role === "lga_officer") {
      if (lgaId) return access.lgaIds.includes(lgaId);
      if (entityId) {
        const entity = await entityOf(entityId);
        return Boolean(entity && access.lgaIds.includes(entity.lga_id));
      }
      return false;
    }
    return false;
  };
}

export const RESULT_ACCESS_DENIED = "Your account is not allowed to enter results for this location.";
export const SUPER_ADMIN_ONLY = "Only a Super Admin can change this.";
