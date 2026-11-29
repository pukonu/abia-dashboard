import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { isDatabaseConfigured, query, queryOne } from "./db";

/**
 * Accounts and sessions, kept in the app's own database (app_users and
 * app_sessions, migration 24_app_auth). Server only.
 *
 * Passwords are bcrypt hashes; the ones carried over from Supabase Auth
 * ($2a$…) verify unchanged. An account without a hash can only come in through
 * "Sign in with Microsoft".
 *
 * A session is an opaque random token. Only its SHA-256 is stored, so a copy
 * of the database cannot be replayed as a session. The web console keeps the
 * token in an httpOnly cookie; the PWA and the native app send it as
 * `Authorization: Bearer <token>`.
 */

export const SESSION_COOKIE = "abia_session";
export const MIN_PASSWORD_LENGTH = 8;

export type SessionClient = "web" | "pwa" | "native";
export type AuthProvider = "password" | "microsoft";

export type AppUser = {
  id: string;
  email: string;
  full_name: string | null;
  auth_provider: AuthProvider;
  created_at: string;
  last_sign_in_at: string | null;
};

/** An account as Manage → Users lists it. */
export type AppUserListing = AppUser & {
  has_password: boolean;
  microsoft_sign_in_at: string | null;
};

const SESSION_DAYS: Record<SessionClient, number> = { web: 30, pwa: 90, native: 90 };
const USER_COLUMNS = "u.id, u.email, u.full_name, u.auth_provider, u.created_at, u.last_sign_in_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isAuthConfigured(): boolean {
  return isDatabaseConfigured();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

/** Name or email stamped on results (`entered_by`) and GPS captures. */
export function userLabel(user: Pick<AppUser, "email" | "full_name">): string {
  return user.full_name || user.email;
}

/* ------------------------------------------------------------------ */
/* Sign-in throttling (per process; one container serves the app)      */
/* ------------------------------------------------------------------ */

const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const MAX_TRACKED = 10_000;
const failures = new Map<string, { count: number; first: number }>();

function throttleKey(email: string): string {
  return email.trim().toLowerCase().slice(0, 320);
}

function isThrottled(email: string): boolean {
  const entry = failures.get(throttleKey(email));
  if (!entry) return false;
  if (Date.now() - entry.first > FAILURE_WINDOW_MS) {
    failures.delete(throttleKey(email));
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

function recordFailure(email: string) {
  const key = throttleKey(email);
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > FAILURE_WINDOW_MS) {
    // Bound the map: someone guessing at made-up addresses must not grow it forever.
    if (failures.size >= MAX_TRACKED) {
      const cutoff = Date.now() - FAILURE_WINDOW_MS;
      for (const [k, v] of failures) if (v.first < cutoff) failures.delete(k);
      if (failures.size >= MAX_TRACKED) failures.clear();
    }
    failures.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count++;
  }
}

// Compared against when the email is unknown, so timing does not reveal which accounts exist.
let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), 10);
  return dummyHash;
}

export type SignInResult = { user: AppUser } | { error: string };

export async function verifyCredentials(email: string, password: string): Promise<SignInResult> {
  if (!email || !password) return { error: "Email and password are required." };
  if (isThrottled(email)) return { error: "Too many failed sign-in attempts. Try again in 15 minutes." };

  const row = await queryOne<AppUser & { password_hash: string | null }>(
    `select ${USER_COLUMNS}, u.password_hash from app_users u where lower(u.email) = lower($1)`,
    [email.trim()]
  );
  const matches = await bcrypt.compare(password, row?.password_hash || (await getDummyHash()));
  if (!row || !row.password_hash || !matches) {
    recordFailure(email);
    return { error: "Invalid email or password." };
  }
  failures.delete(throttleKey(email));
  await query("update app_users set last_sign_in_at = now() where id = $1", [row.id]);
  const { password_hash: _hash, ...user } = row;
  void _hash;
  return { user };
}

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

export async function createSession(
  userId: string,
  client: SessionClient
): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString("base64url");
  const row = await queryOne<{ expires_at: string }>(
    `insert into app_sessions (token_hash, user_id, client, expires_at)
     values ($1, $2, $3, now() + make_interval(days => $4::int))
     returning expires_at`,
    [hashToken(token), userId, client, SESSION_DAYS[client]]
  );
  return { token, expiresAt: row!.expires_at };
}

/** The signed-in user for a session token, sliding its expiry at most once a day. */
export async function getSessionUser(token: string | null | undefined): Promise<AppUser | null> {
  if (!token || token.length > 200 || !isDatabaseConfigured()) return null;
  const tokenHash = hashToken(token);
  const row = await queryOne<AppUser & { client: SessionClient; stale: boolean }>(
    `select ${USER_COLUMNS}, s.client, s.last_used_at < now() - interval '1 day' as stale
       from app_sessions s join app_users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [tokenHash]
  );
  if (!row) return null;
  const { client, stale, ...user } = row;
  if (stale) {
    await query(
      `update app_sessions set last_used_at = now(), expires_at = now() + make_interval(days => $2::int)
        where token_hash = $1`,
      [tokenHash, SESSION_DAYS[client] ?? 30]
    );
  }
  return user;
}

/** Ends a session (and sweeps expired ones). */
export async function revokeSession(token: string | null | undefined): Promise<void> {
  if (!token || !isDatabaseConfigured()) return;
  await query("delete from app_sessions where token_hash = $1 or expires_at < now()", [hashToken(token)]);
}

/** Bearer token from an API request (PWA / native app). */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function getBearerUser(request: Request): Promise<AppUser | null> {
  return getSessionUser(bearerToken(request));
}

/* ------------------------------------------------------------------ */
/* Web console (cookie sessions)                                       */
/* ------------------------------------------------------------------ */

/** The signed-in user of this request, from the session cookie. One lookup per request. */
export const getServerUser = cache(async (): Promise<AppUser | null> => {
  if (!isAuthConfigured()) return null;
  const store = await cookies();
  try {
    return await getSessionUser(store.get(SESSION_COOKIE)?.value);
  } catch (err) {
    console.error("Session lookup failed:", err instanceof Error ? err.message : err);
    return null;
  }
});

/** Secure cookies in production, except when the site is opened on localhost over plain http. */
async function cookieIsSecure(): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return false;
  const requestHeaders = await headers();
  const proto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (proto === "https") return true;
  const host = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "").split(",")[0].trim();
  return !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
}

/** Starts a web session for an account and sets its cookie (server actions and route handlers). */
export async function startWebSession(userId: string): Promise<void> {
  const session = await createSession(userId, "web");
  const store = await cookies();
  store.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: await cookieIsSecure(),
    sameSite: "lax",
    path: "/",
    expires: new Date(session.expiresAt),
  });
}

/** Signs in with email + password and sets the session cookie (server actions only). */
export async function signInWithPassword(email: string, password: string): Promise<SignInResult> {
  const result = await verifyCredentials(email, password);
  if ("error" in result) return result;
  await startWebSession(result.user.id);
  return result;
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  try {
    await revokeSession(store.get(SESSION_COOKIE)?.value);
  } catch (err) {
    console.error("Sign-out could not end the session:", err instanceof Error ? err.message : err);
  }
  store.delete(SESSION_COOKIE);
}

/* ------------------------------------------------------------------ */
/* Sign in with Microsoft                                              */
/* ------------------------------------------------------------------ */

/**
 * The account for an email address Microsoft has verified (see
 * `verifyIdToken` in microsoft-sso.ts, which refuses unverified addresses).
 *
 * The address is the link: an existing account with the same email, however
 * it was created, is the same account and keeps its role and password. When
 * there is none, a new account is created with no password and no role, so it
 * is a view-only Guest until a Super Admin gives it a role.
 */
export async function findOrCreateMicrosoftUser(verifiedEmail: string): Promise<{ user: AppUser; created: boolean }> {
  const email = verifiedEmail.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error("Microsoft sign-in needs a valid email address.");

  const stamp = "last_sign_in_at = now(), microsoft_sign_in_at = now()";
  const existing = await queryOne<AppUser>(
    `update app_users u set ${stamp} where lower(u.email) = $1 returning ${USER_COLUMNS}`,
    [email]
  );
  if (existing) return { user: existing, created: false };

  const inserted = await queryOne<AppUser>(
    `insert into app_users as u (email, auth_provider, last_sign_in_at, microsoft_sign_in_at)
     values ($1, 'microsoft', now(), now())
     on conflict (lower(email)) do nothing
     returning ${USER_COLUMNS}`,
    [email]
  );
  if (inserted) return { user: inserted, created: true };

  // Lost a race with another sign-in for the same address: the row exists now.
  const raced = await queryOne<AppUser>(
    `update app_users u set ${stamp} where lower(u.email) = $1 returning ${USER_COLUMNS}`,
    [email]
  );
  if (!raced) throw new Error("The account could not be created.");
  return { user: raced, created: false };
}

/* ------------------------------------------------------------------ */
/* User administration                                                 */
/* ------------------------------------------------------------------ */

export async function countUsers(): Promise<number> {
  const row = await queryOne<{ count: number }>("select count(*) as count from app_users");
  return row?.count ?? 0;
}

export async function listUsers(): Promise<AppUserListing[]> {
  return query<AppUserListing>(
    `select ${USER_COLUMNS}, u.password_hash is not null as has_password, u.microsoft_sign_in_at
       from app_users u order by lower(u.email)`
  );
}

export function passwordError(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  // bcrypt reads only the first 72 bytes; refuse rather than silently ignore the rest.
  if (Buffer.byteLength(password, "utf8") > 72) return "Use a password of at most 72 characters.";
  return null;
}

export async function createUser(email: string, password: string): Promise<{ user: AppUser } | { error: string }> {
  const address = email.trim().toLowerCase();
  if (!EMAIL.test(address) || address.length > 254) return { error: "Enter a valid email address." };
  const invalid = passwordError(password);
  if (invalid) return { error: invalid };
  try {
    const user = await queryOne<AppUser>(
      `insert into app_users as u (email, password_hash) values ($1, $2) returning ${USER_COLUMNS}`,
      [address, await hashPassword(password)]
    );
    return { user: user! };
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return { error: "A user with this email address has already been registered." };
    }
    throw err;
  }
}

/**
 * Sets (or resets) an account's password and ends its sessions everywhere, so
 * whoever knew the old password is signed out.
 */
export async function setUserPassword(userId: string, password: string): Promise<{ ok: true } | { error: string }> {
  if (!UUID.test(userId)) return { error: "Unknown account." };
  const invalid = passwordError(password);
  if (invalid) return { error: invalid };
  const updated = await query(
    "update app_users set password_hash = $2, updated_at = now() where id = $1 returning id",
    [userId, await hashPassword(password)]
  );
  if (!updated.length) return { error: "Unknown account." };
  await query("delete from app_sessions where user_id = $1", [userId]);
  return { ok: true };
}

/** Removes an account; its sessions, role, MDA / LGA assignments and API keys go with it. */
export async function deleteUser(userId: string): Promise<boolean> {
  if (!UUID.test(userId)) return false;
  const deleted = await query("delete from app_users where id = $1 returning id", [userId]);
  return deleted.length > 0;
}
