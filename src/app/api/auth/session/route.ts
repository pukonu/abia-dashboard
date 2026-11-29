import { getBearerUser } from "@/lib/auth";
import { appError, appJson, appPreflight } from "@/lib/app-api";
import { loadManageAccess } from "@/lib/manage-access";

/**
 * The bearer token's user and capture access.
 * GET → { user: { id, email, fullName }, access: { role, mdaIds, lgaIds } } or 401.
 */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return appPreflight();
}

export async function GET(request: Request) {
  try {
    const user = await getBearerUser(request);
    if (!user) return appError(401, "Your session has ended. Please sign in again.");
    const access = await loadManageAccess(user.id);
    return appJson({
      user: { id: user.id, email: user.email, fullName: user.full_name },
      access: { role: access.role, mdaIds: access.mdaIds, lgaIds: access.lgaIds },
    });
  } catch (err) {
    console.error("Session check failed:", err);
    return appError(500, "Could not check your session.");
  }
}
