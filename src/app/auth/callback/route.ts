import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { findOrCreateMicrosoftUser, isAuthConfigured, startWebSession } from "@/lib/auth";
import { canEnterResults, loadManageAccess } from "@/lib/manage-access";
import {
  decodeSsoFlow,
  describeProviderError,
  exchangeCodeForIdToken,
  getMicrosoftSsoConfig,
  SSO_CALLBACK_PATH,
  SSO_FLOW_COOKIE,
  stateMatches,
  verifyIdToken,
} from "@/lib/microsoft-sso";
import { safeManagePath } from "@/lib/safe-next";

export const dynamic = "force-dynamic";

/**
 * Where Microsoft sends people back after "Sign in with Microsoft".
 *
 * It checks the state against this browser's attempt, redeems the code with
 * Microsoft for an ID token, verifies it and applies the app's rule (allowed
 * tenants and/or verified email domains; the app registration itself lets any
 * Microsoft account in) and only then starts the same cookie session a
 * password sign-in starts. An account that fails a check never gets a session
 * or a user record.
 *
 * The verified email address decides the account: an existing account with
 * that address (however it was created) is the same person and keeps its role;
 * otherwise a new account is created with no password and no role. Like any
 * account without a row in `manage_user_roles` it is a view-only Guest until a
 * Super Admin assigns a role in Manage → Users.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const cookieStore = await cookies();
  const flow = decodeSsoFlow(cookieStore.get(SSO_FLOW_COOKIE)?.value);
  // One attempt, one use: the cookie goes whatever happens next.
  cookieStore.delete({ name: SSO_FLOW_COOKIE, path: SSO_CALLBACK_PATH });
  const next = safeManagePath(flow?.next);

  const failWith = (message: string): never =>
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(message)}`);

  const config = getMicrosoftSsoConfig();
  if (!isAuthConfigured() || !config) {
    return failWith("Microsoft sign-in is not set up for this site yet. Use your email and password.");
  }

  const providerError = params.get("error");
  if (providerError) {
    return failWith(describeProviderError(providerError, params.get("error_description")));
  }

  const code = params.get("code");
  if (!flow || !code) {
    return failWith("Microsoft sign-in did not complete, or took longer than ten minutes. Start again from this page.");
  }
  if (!stateMatches(flow, params.get("state"))) {
    return failWith("That Microsoft sign-in does not belong to this browser session. Start again from this page.");
  }

  const exchange = await exchangeCodeForIdToken(config, flow, code);
  if (!exchange.ok) return failWith(exchange.reason);

  const check = await verifyIdToken(exchange.idToken, config, flow);
  if (!check.ok) return failWith(check.reason);

  let userId: string;
  try {
    const { user } = await findOrCreateMicrosoftUser(check.email);
    await startWebSession(user.id);
    userId = user.id;
  } catch (err) {
    // Fail closed: no account and no session unless every step worked.
    console.error("Microsoft sign-in: the account or session could not be saved:", err instanceof Error ? err.message : err);
    return failWith("Microsoft sign-in could not be completed. Try again, or use your password.");
  }

  let mayManage = false;
  try {
    mayManage = canEnterResults(await loadManageAccess(userId));
  } catch {
    mayManage = false;
  }
  if (mayManage) {
    redirect(next);
  }
  // Signed in, but no role yet: the sign-in page explains the view-only state.
  redirect("/login");
}
