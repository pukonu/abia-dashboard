"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  countUsers,
  createUser,
  deleteUser,
  isAuthConfigured,
  setUserPassword,
  signInWithPassword,
  signOut,
  startWebSession,
} from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/manage-access";
import {
  beginSsoFlow,
  encodeSsoFlow,
  getMicrosoftSsoConfig,
  SSO_CALLBACK_PATH,
  SSO_FLOW_COOKIE,
  SSO_FLOW_MAX_AGE_SECONDS,
} from "@/lib/microsoft-sso";
import { safeManagePath } from "@/lib/safe-next";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function asString(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Passwords typed into these forms have always had surrounding spaces removed; keep that so existing ones still match. */
function asPassword(value: FormDataEntryValue | null): string {
  return asString(value);
}

export async function signInManageUser(formData: FormData) {
  const next = safeManagePath(asString(formData.get("next")));
  const email = asString(formData.get("email"));
  const password = asPassword(formData.get("password"));
  if (!email || !password) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent("Email and password are required.")}`);
  }

  let result: Awaited<ReturnType<typeof signInWithPassword>>;
  try {
    result = await signInWithPassword(email, password);
  } catch (error) {
    console.error("Sign-in failed:", errorMessage(error));
    result = { error: "Could not sign in. Try again shortly." };
  }
  if ("error" in result) {
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(result.error)}`);
  }

  redirect(next);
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
  await signOut();
  redirect("/login?msg=" + encodeURIComponent("Signed out."));
}

/**
 * First-user setup on /login: only while there is no account at all. The
 * account it creates is the Super Admin.
 */
export async function bootstrapManageUser(formData: FormData) {
  const next = safeManagePath(asString(formData.get("next")));
  const backWith = (message: string) => `/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(message)}`;
  if (!isAuthConfigured()) {
    redirect(backWith("The database is not configured, so first-user setup is unavailable."));
  }

  const email = asString(formData.get("email"));
  const password = asPassword(formData.get("password"));
  if (!email || !password) {
    redirect(backWith("Email and password are required."));
  }

  let outcome: { userId: string } | { error: string };
  try {
    if ((await countUsers()) > 0) {
      outcome = { error: "A manage user already exists. Please sign in instead." };
    } else {
      const created = await createUser(email, password);
      if ("error" in created) {
        outcome = created;
      } else {
        // The first account is the Super Admin; without a role row it would be a Guest.
        // Two people racing through this form: only the earliest account gets the role.
        const granted = await withTransaction(async (db) => {
          const first = await db.query<{ id: string }>("select id from app_users order by created_at, id limit 1");
          if (first.rows[0]?.id !== created.user.id) return false;
          await db.query(
            `insert into manage_user_roles (user_id, role, updated_at) values ($1, 'super_admin', now())
             on conflict (user_id) do update set role = excluded.role, updated_at = excluded.updated_at`,
            [created.user.id]
          );
          return true;
        });
        if (!granted) {
          await deleteUser(created.user.id);
          outcome = { error: "A manage user already exists. Please sign in instead." };
        } else {
          outcome = { userId: created.user.id };
        }
      }
    }
  } catch (err) {
    console.error("First-user setup failed:", errorMessage(err));
    outcome = { error: "The first account could not be created. Check the database connection and try again." };
  }
  if ("error" in outcome) redirect(backWith(outcome.error));

  let signedIn = true;
  try {
    await startWebSession(outcome.userId);
  } catch (err) {
    console.error("First-user setup: sign-in failed:", errorMessage(err));
    signedIn = false;
  }
  if (!signedIn) redirect(backWith("The account was created. Sign in with it now."));
  redirect(next);
}

export async function createManageUser(formData: FormData) {
  const backTo = "/manage/users";
  await requireSuperAdmin(backTo);

  const email = asString(formData.get("email"));
  const password = asPassword(formData.get("password"));
  if (!email || !password) {
    redirect(`${backTo}?err=${encodeURIComponent("Email and password are required.")}`);
  }

  let created: Awaited<ReturnType<typeof createUser>>;
  try {
    created = await createUser(email, password);
  } catch (err) {
    created = { error: `Could not create the user: ${errorMessage(err)}` };
  }
  if ("error" in created) {
    redirect(`${backTo}?err=${encodeURIComponent(created.error)}`);
  }
  const access = await saveUserAccess(created.user.id, formData);
  revalidatePath("/manage/users");
  redirect(
    access.error
      ? `${backTo}?err=${encodeURIComponent(`User created, but access could not be saved: ${access.error}`)}`
      : `${backTo}?msg=${encodeURIComponent("User created.")}`
  );
}

const ROLES = new Set(["super_admin", "data_analyst", "mda_admin", "lga_officer", "guest"]);

/**
 * Writes a user's role and MDA / LGA assignments in one transaction. They
 * decide what the account may save in Manage, through an API key, and from
 * the PWA and the native app.
 */
async function saveUserAccess(userId: string, formData: FormData): Promise<{ error?: string }> {
  const roleRaw = asString(formData.get("role"));
  const role = ROLES.has(roleRaw) ? roleRaw : "guest";
  const mdaIds = [...new Set(formData.getAll("mda_ids").map(String).filter(Boolean))];
  const lgaIds = [...new Set(formData.getAll("lga_ids").map(String).filter(Boolean))];
  if (!UUID.test(userId)) return { error: "Unknown user." };
  if (![...mdaIds, ...lgaIds].every((id) => UUID.test(id))) return { error: "Choose MDAs and LGAs from the lists." };

  try {
    await withTransaction(async (db) => {
      await db.query(
        `insert into manage_user_roles (user_id, role, updated_at) values ($1, $2, now())
         on conflict (user_id) do update set role = excluded.role, updated_at = excluded.updated_at`,
        [userId, role]
      );
      await db.query("delete from manage_user_mdas where user_id = $1", [userId]);
      if (mdaIds.length) {
        await db.query("insert into manage_user_mdas (user_id, mda_id) select $1, unnest($2::uuid[])", [userId, mdaIds]);
      }
      await db.query("delete from manage_user_lgas where user_id = $1", [userId]);
      if (lgaIds.length) {
        await db.query("insert into manage_user_lgas (user_id, lga_id) select $1, unnest($2::uuid[])", [userId, lgaIds]);
      }
    });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  return {};
}

export async function updateManageUserAccess(formData: FormData) {
  const backTo = "/manage/users";
  const current = await requireSuperAdmin(backTo);

  const userId = asString(formData.get("user_id"));
  if (!userId) redirect(`${backTo}?err=${encodeURIComponent("Missing user id.")}`);
  // Stops a Super Admin locking themselves out by changing their own role.
  if (userId === current.userId && asString(formData.get("role")) !== "super_admin") {
    redirect(`${backTo}?err=${encodeURIComponent("You cannot remove your own Super Admin role. Ask another Super Admin to change it.")}`);
  }
  const access = await saveUserAccess(userId, formData);
  revalidatePath("/manage/users");
  redirect(
    access.error
      ? `${backTo}?err=${encodeURIComponent(access.error)}`
      : `${backTo}?msg=${encodeURIComponent("Access updated.")}`
  );
}

/**
 * A Super Admin sets or resets an account's password. The account is signed
 * out everywhere; setting a password on a Microsoft-only account lets it sign
 * in either way.
 */
export async function setManageUserPassword(formData: FormData) {
  const backTo = "/manage/users";
  const current = await requireSuperAdmin(backTo);

  const userId = asString(formData.get("user_id"));
  const password = asPassword(formData.get("password"));
  if (!userId) redirect(`${backTo}?err=${encodeURIComponent("Missing user id.")}`);
  if (!password) redirect(`${backTo}?err=${encodeURIComponent("Enter the new password.")}`);

  let result: Awaited<ReturnType<typeof setUserPassword>>;
  try {
    result = await setUserPassword(userId, password);
    // Resetting your own password ends your sessions too; start a fresh one.
    if ("ok" in result && userId === current.userId) await startWebSession(userId);
  } catch (err) {
    result = { error: `Could not set the password: ${errorMessage(err)}` };
  }
  if ("error" in result) redirect(`${backTo}?err=${encodeURIComponent(result.error)}`);

  revalidatePath("/manage/users");
  redirect(`${backTo}?msg=${encodeURIComponent("Password set. The account has been signed out everywhere.")}`);
}

export async function deleteManageUser(formData: FormData) {
  const backTo = "/manage/users";
  const currentUser = await requireSuperAdmin(backTo);

  const userId = asString(formData.get("user_id"));
  if (!userId) redirect(`${backTo}?err=${encodeURIComponent("Missing user id.")}`);
  if (userId === currentUser.userId) {
    redirect(`${backTo}?err=${encodeURIComponent("You cannot delete the user you are currently signed in as.")}`);
  }

  let error: string | null = null;
  try {
    if (!(await deleteUser(userId))) error = "That user no longer exists.";
  } catch (err) {
    error = errorMessage(err);
  }
  if (error) redirect(`${backTo}?err=${encodeURIComponent(error)}`);

  revalidatePath("/manage/users");
  redirect(`${backTo}?msg=${encodeURIComponent("User deleted.")}`);
}
