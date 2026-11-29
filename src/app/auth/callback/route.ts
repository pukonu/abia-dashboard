import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { canEnterResults, loadManageAccess } from "@/lib/manage-access";
import {
  decodeSsoFlow,
  describeProviderError,
  exchangeCodeForIdToken,
  getMicrosoftSsoConfig,
  MICROSOFT_PROVIDER,
  SSO_CALLBACK_PATH,
  SSO_FLOW_COOKIE,
  stateMatches,
  verifyIdToken,
} from "@/lib/microsoft-sso";
import { safeManagePath } from "@/lib/safe-next";
import { getAdminClient } from "@/lib/supabase-admin";
import { createServerSupabase, isAuthConfigured } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

/**
 * Where Microsoft sends people back after "Sign in with Microsoft".
 *
 * It checks the state against this browser's attempt, redeems the code with
 * Microsoft for an ID token, verifies it and applies the app's rule (allowed
 * tenants and/or verified email domains; the app registration itself lets any
 * Microsoft account in) and only then asks Supabase to turn it into the same
 * session cookies a password sign-in sets. An account that fails a check never
 * gets a session or a user record.
 *
 * A first-time Microsoft user gets no role here. Like any account without a
 * row in `manage_user_roles` they are a view-only Guest until a Super Admin
 * assigns a role in Manage → Users.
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

  const supabase = await createServerSupabase();
  let userId: string | null = null;
  let failure = "Microsoft sign-in could not be completed. Try again, or use your password.";
  try {
    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: MICROSOFT_PROVIDER,
      token: exchange.idToken,
      nonce: flow.nonce,
    });
    if (error) {
      // Supabase's reason (provider disabled, audience mismatch, …) is for the administrator; it holds no token.
      console.error(`Microsoft sign-in: Supabase refused the ID token (${error.code ?? error.status ?? "error"}: ${error.message}).`);
      if (error.code === "provider_disabled" || /not enabled/i.test(error.message)) {
        failure = "Microsoft sign-in is not switched on yet. Use your email and password, or ask the administrator to enable it.";
      } else if (/audience/i.test(error.message)) {
        failure = "Microsoft sign-in is not fully set up (the client ID in Supabase does not match). Use your password and tell the administrator.";
      }
    } else {
      userId = data.user?.id ?? null;
    }
  } catch {
    userId = null;
  }
  if (!userId) return failWith(failure);

  const admin = getAdminClient();
  const access = admin ? await loadManageAccess(admin, userId) : null;
  if (access && canEnterResults(access)) {
    redirect(next);
  }
  // Signed in, but no role yet: the sign-in page explains the view-only state.
  redirect("/login");
}
