import { redirect } from "next/navigation";
import { getServerUser } from "./auth";
import { query, queryOne } from "./db";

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Role and MDA / LGA assignments of one account (Guest when it has no role row). */
export async function loadManageAccess(userId: string): Promise<ManageAccess> {
  if (!UUID.test(userId)) return { userId, role: "guest", mdaIds: [], lgaIds: [] };
  const [roleRow, assignments, lgaAssignments] = await Promise.all([
    queryOne<{ role: ManageRole }>("select role from manage_user_roles where user_id = $1", [userId]),
    query<{ mda_id: string }>("select mda_id from manage_user_mdas where user_id = $1", [userId]),
    query<{ lga_id: string }>("select lga_id from manage_user_lgas where user_id = $1", [userId]),
  ]);
  return {
    userId,
    role: roleRow?.role ?? "guest",
    mdaIds: assignments.map((assignment) => assignment.mda_id),
    lgaIds: lgaAssignments.map((assignment) => assignment.lga_id),
  };
}

/**
 * The signed-in user's access, or null when nobody is signed in. If the
 * database cannot be read the user is treated as a Guest: no access is the
 * safe answer.
 */
export async function getManageAccess(): Promise<ManageAccess | null> {
  const user = await getServerUser();
  if (!user) return null;
  try {
    return await loadManageAccess(user.id);
  } catch (err) {
    console.error("Could not load the user's role:", err instanceof Error ? err.message : err);
    return { userId: user.id, role: "guest", mdaIds: [], lgaIds: [] };
  }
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
 * location. This is the one place the rule lives: the Manage console, the
 * publishing API (/api/v1/results) and the phone apps' API (/api/results) all
 * go through it.
 *
 *   super_admin, data_analyst  any result
 *   mda_admin                  facilities of their MDAs; otherwise indicators
 *                              their MDAs are responsible for
 *   lga_officer                returns for their LGAs and facilities inside them
 *   guest                      nothing
 *
 * Lookups are cached, so one checker can vet a whole batch or CSV import.
 */
export function resultWriteChecker(access: ManageAccess): (location: ResultLocation) => Promise<boolean> {
  const entities = new Map<string, Promise<{ mda_id: string; lga_id: string } | null>>();
  const indicatorMdas = new Map<string, Promise<string | null>>();

  const entityOf = (id: string) => {
    let hit = entities.get(id);
    if (!hit) {
      hit = UUID.test(id)
        ? queryOne<{ mda_id: string; lga_id: string }>("select mda_id, lga_id from entities where id = $1", [id])
        : Promise.resolve(null);
      entities.set(id, hit);
    }
    return hit;
  };
  const responsibleMdaOf = (id: string) => {
    let hit = indicatorMdas.get(id);
    if (!hit) {
      hit = UUID.test(id)
        ? queryOne<{ responsible_mda_id: string | null }>("select responsible_mda_id from indicators where id = $1", [
            id,
          ]).then((row) => row?.responsible_mda_id ?? null)
        : Promise.resolve(null);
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
