import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { canEnterResults, loadManageAccess } from "@/lib/manage-access";
import { checkMicrosoftAccount, describeProviderError, getMicrosoftSsoConfig, SSO_NEXT_COOKIE } from "@/lib/microsoft-sso";
import { safeManagePath } from "@/lib/safe-next";
import { getAdminClient } from "@/lib/supabase-admin";
import { createServerSupabase, isAuthConfigured } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

/**
 * Where Microsoft sign-in comes back to. Supabase Auth has already verified
 * Microsoft's ID token and hands over a one-time code; this route exchanges it
 * for the same session cookies a password sign-in sets, then applies the
 * app's own rule (tenant and, optionally, email domain) before letting the
 * session stand.
 *
 * A first-time Microsoft user gets no role here. Like any account without a
 * row in `manage_user_roles` they are a view-only Guest until a Super Admin
 * assigns a role in Manage → Users.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const cookieStore = await cookies();
  const next = safeManagePath(cookieStore.get(SSO_NEXT_COOKIE)?.value ?? params.get("next"));
  cookieStore.delete({ name: SSO_NEXT_COOKIE, path: "/auth/callback" });

  const failWith = (message: string): never =>
    redirect(`/login?next=${encodeURIComponent(next)}&err=${encodeURIComponent(message)}`);

  const config = getMicrosoftSsoConfig();
  if (!isAuthConfigured() || !config) {
    return failWith("Microsoft sign-in is not set up for this site yet. Use your email and password.");
  }

  const providerError = params.get("error") ?? params.get("error_code");
  if (providerError) {
    return failWith(describeProviderError(providerError, params.get("error_description")));
  }

  const code = params.get("code");
  if (!code) {
    return failWith("Microsoft sign-in did not complete. Start again from this page.");
  }

  const supabase = await createServerSupabase();
  let user = null;
  try {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) user = data.user;
  } catch {
    user = null;
  }
  if (!user) {
    return failWith(
      "Microsoft sign-in could not be completed. The link may have expired or been opened in a different browser. Try again."
    );
  }

  const check = checkMicrosoftAccount(user, config);
  if (!check.ok) {
    // Drop the session that was just created; the account stays a role-less Guest.
    await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    return failWith(check.reason);
  }

  const admin = getAdminClient();
  const access = admin ? await loadManageAccess(admin, user.id) : null;
  if (access && canEnterResults(access)) {
    redirect(next);
  }
  // Signed in, but no role yet: the sign-in page explains the view-only state.
  redirect("/login");
}
