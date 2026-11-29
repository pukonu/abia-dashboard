import { createSession, verifyCredentials, type SessionClient } from "@/lib/auth";
import { appError, appJson, appPreflight } from "@/lib/app-api";
import { isDatabaseConfigured } from "@/lib/db";
import { loadManageAccess } from "@/lib/manage-access";

/**
 * PWA / native sign-in.
 * POST { email, password, client?: "pwa" | "native" }
 *   → { token, expiresAt, user: { id, email, fullName }, access: { role, mdaIds, lgaIds } }
 * The token goes in `Authorization: Bearer <token>` on later calls.
 */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return appPreflight();
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) return appError(503, "Sign-in is not available right now.");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const client: SessionClient = body?.client === "native" ? "native" : "pwa";

  try {
    const result = await verifyCredentials(email, password);
    if ("error" in result) return appError(401, result.error);
    const session = await createSession(result.user.id, client);
    const access = await loadManageAccess(result.user.id);
    return appJson({
      token: session.token,
      expiresAt: session.expiresAt,
      user: { id: result.user.id, email: result.user.email, fullName: result.user.full_name },
      access: { role: access.role, mdaIds: access.mdaIds, lgaIds: access.lgaIds },
    });
  } catch (err) {
    console.error("App sign-in failed:", err);
    return appError(500, "Could not sign in. Please try again.");
  }
}
