"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/manage-access";
import {
  beginSsoFlow,
  encodeSsoFlow,
  getMicrosoftSsoConfig,
  MICROSOFT_PROVIDER,
  SSO_CALLBACK_PATH,
  SSO_FLOW_COOKIE,
  SSO_FLOW_MAX_AGE_SECONDS,
} from "@/lib/microsoft-sso";
import { safeManagePath } from "@/lib/safe-next";
import { createServerSupabase, isAuthConfigured } from "@/lib/supabase-auth";
import { getAdminClient } from "@/lib/supabase-admin";

function asString(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function signInManageUser(formData: FormData) {
  const next = safeManagePath(asString(formData.get("next")));
  const email = asString(formData.get("email"));
  const password = asString(formData.get("password"));
  if (!email || !password) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent("Email and password are required.")}`);
  }

  try {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(error.message)}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not sign in.";
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(message)}`);
  }

  redirect(next);
}

/**
 * Asks Supabase Auth whether its Microsoft (Azure) provider is switched on.
 * Returns null when the auth service cannot be reached.
 */
async function isMicrosoftProviderEnabled(): Promise<boolean | null> {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const settings = (await response.json()) as { external?: Record<string, unknown> };
    return settings.external?.[MICROSOFT_PROVIDER] === true;
  } catch {
    return null;
  }
}

/** Origin of the site as the browser sees it, for the address Microsoft sends people back to. */
async function siteOrigin(): Promise<string | null> {
  const requestHeaders = await headers();
  const candidates = [
    requestHeaders.get("origin"),
    (() => {
      const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
      if (!host) return null;
      const proto = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
      return `${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`;
    })(),
    process.env.NEXT_PUBLIC_APP_URL,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
    } catch {
      // Not a URL; try the next source.
    }
  }
  return null;
}

/**
 * Starts "Sign in with Microsoft": sends the browser to the organisation's
 * Microsoft sign-in page (authorization-code flow with PKCE). Microsoft returns
 * to `/auth/callback` on this site, which finishes the sign-in.
 */
export async function signInWithMicrosoft(formData: FormData) {
  const next = safeManagePath(asString(formData.get("next")));
  const backWith = (message: string) => `/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(message)}`;

  const config = getMicrosoftSsoConfig();
  if (!isAuthConfigured() || !config) {
    redirect(backWith("Microsoft sign-in is not set up for this site yet. Use your email and password."));
  }
  // Checked first so nobody is sent to Microsoft only to be refused on the way back.
  const enabled = await isMicrosoftProviderEnabled();
  if (enabled === null) {
    redirect(backWith("The sign-in service could not be reached. Try again shortly, or use your email and password."));
  }
  if (!enabled) {
    redirect(backWith("Microsoft sign-in is not switched on yet. Use your email and password, or ask the administrator to enable it."));
  }
  const origin = await siteOrigin();
  if (!origin) {
    redirect(backWith("Could not work out this site's address to start Microsoft sign-in."));
  }

  const { flow, authorizeUrl } = beginSsoFlow(config, origin, next);
  const cookieStore = await cookies();
  cookieStore.set(SSO_FLOW_COOKIE, encodeSsoFlow(flow), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && !origin.startsWith("http://localhost"),
    path: SSO_CALLBACK_PATH,
    maxAge: SSO_FLOW_MAX_AGE_SECONDS,
  });
  redirect(authorizeUrl);
}

export async function signOutManageUser() {
  const supabase = await createServerSupabase();
  await supabase.auth.signOut();
  redirect("/login?msg=" + encodeURIComponent("Signed out."));
}

export async function bootstrapManageUser(formData: FormData) {
  const next = safeManagePath(asString(formData.get("next")));
  const admin = getAdminClient();
  if (!admin) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY is not set in .env — first-user setup is unavailable.")}`);
  }

  const existing = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (existing.error) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(existing.error.message)}`);
  }
  if ((existing.data?.users ?? []).length > 0) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent("A manage user already exists. Please sign in instead.")}`);
  }

  const email = asString(formData.get("email"));
  const password = asString(formData.get("password"));
  if (!email || !password) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent("Email and password are required.")}`);
  }

  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (created.error) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(created.error.message)}`);
  }
  // The first account is the Super Admin; without a role row it would be a Guest.
  const granted = await admin
    .from("manage_user_roles")
    .upsert({ user_id: created.data.user.id, role: "super_admin", updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (granted.error) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(`Account created, but its Super Admin role could not be saved: ${granted.error.message}`)}`);
  }

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(error.message)}`);
  }

  redirect(next);
}

export async function createManageUser(formData: FormData) {
  const backTo = "/manage/users";
  await requireSuperAdmin(backTo);
  const admin = getAdminClient();
  if (!admin) redirect(`${backTo}?err=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY is not set in .env — user management is disabled.")}`);

  const email = asString(formData.get("email"));
  const password = asString(formData.get("password"));
  if (!email || !password) {
    redirect(`${backTo}?err=${encodeURIComponent("Email and password are required.")}`);
  }

  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) {
    redirect(`${backTo}?err=${encodeURIComponent(error.message)}`);
  }
  const access = await saveUserAccess(admin, created.user.id, formData);
  revalidatePath("/manage/users");
  redirect(
    access.error
      ? `${backTo}?err=${encodeURIComponent(`User created, but access could not be saved: ${access.error}`)}`
      : `${backTo}?msg=${encodeURIComponent("User created.")}`
  );
}

const ROLES = new Set(["super_admin", "data_analyst", "mda_admin", "lga_officer", "guest"]);

/**
 * Writes a user's role and MDA / LGA assignments, which the database's
 * capture policies use to decide what the PWA and native app may save.
 */
async function saveUserAccess(
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
  userId: string,
  formData: FormData
): Promise<{ error?: string }> {
  const roleRaw = asString(formData.get("role"));
  const role = ROLES.has(roleRaw) ? roleRaw : "guest";
  const mdaIds = formData.getAll("mda_ids").map(String).filter(Boolean);
  const lgaIds = formData.getAll("lga_ids").map(String).filter(Boolean);

  const roleSave = await admin
    .from("manage_user_roles")
    .upsert({ user_id: userId, role, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (roleSave.error) return { error: roleSave.error.message };

  const mdaClear = await admin.from("manage_user_mdas").delete().eq("user_id", userId);
  if (mdaClear.error) return { error: mdaClear.error.message };
  if (mdaIds.length) {
    const mdaSave = await admin.from("manage_user_mdas").insert(mdaIds.map((mda_id) => ({ user_id: userId, mda_id })));
    if (mdaSave.error) return { error: mdaSave.error.message };
  }

  const lgaClear = await admin.from("manage_user_lgas").delete().eq("user_id", userId);
  if (lgaClear.error) {
    // Older databases (before migration 18) have no LGA assignments.
    return lgaIds.length ? { error: lgaClear.error.message } : {};
  }
  if (lgaIds.length) {
    const lgaSave = await admin.from("manage_user_lgas").insert(lgaIds.map((lga_id) => ({ user_id: userId, lga_id })));
    if (lgaSave.error) return { error: lgaSave.error.message };
  }
  return {};
}

export async function updateManageUserAccess(formData: FormData) {
  const backTo = "/manage/users";
  const current = await requireSuperAdmin(backTo);
  const admin = getAdminClient();
  if (!admin) redirect(`${backTo}?err=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY is not set in .env — user management is disabled.")}`);

  const userId = asString(formData.get("user_id"));
  if (!userId) redirect(`${backTo}?err=${encodeURIComponent("Missing user id.")}`);
  // Stops a Super Admin locking themselves out by changing their own role.
  if (userId === current.userId && asString(formData.get("role")) !== "super_admin") {
    redirect(`${backTo}?err=${encodeURIComponent("You cannot remove your own Super Admin role. Ask another Super Admin to change it.")}`);
  }
  const access = await saveUserAccess(admin, userId, formData);
  revalidatePath("/manage/users");
  redirect(
    access.error
      ? `${backTo}?err=${encodeURIComponent(access.error)}`
      : `${backTo}?msg=${encodeURIComponent("Access updated.")}`
  );
}

export async function deleteManageUser(formData: FormData) {
  const backTo = "/manage/users";
  const currentUser = await requireSuperAdmin(backTo);
  const admin = getAdminClient();
  if (!admin) redirect(`${backTo}?err=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY is not set in .env — user management is disabled.")}`);

  const userId = asString(formData.get("user_id"));
  if (!userId) redirect(`${backTo}?err=${encodeURIComponent("Missing user id.")}`);
  if (userId === currentUser.userId) {
    redirect(`${backTo}?err=${encodeURIComponent("You cannot delete the user you are currently signed in as.")}`);
  }

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) redirect(`${backTo}?err=${encodeURIComponent(error.message)}`);

  revalidatePath("/manage/users");
  redirect(`${backTo}?msg=${encodeURIComponent("User deleted.")}`);
}
