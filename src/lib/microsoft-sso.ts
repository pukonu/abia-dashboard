import type { User } from "@supabase/supabase-js";

/**
 * "Sign in with Microsoft" (Office 365 / Microsoft Entra ID work accounts).
 *
 * The sign-in itself is Supabase Auth's Azure provider. This module holds the
 * app's own rule for who may come in: only accounts of the configured tenant,
 * and optionally only certain email domains. The rule is applied on the server
 * after Supabase has verified Microsoft's ID token, so it does not depend on
 * how the Entra app registration or the Supabase provider is configured.
 */

/** Name Supabase Auth gives the Microsoft provider. */
export const MICROSOFT_PROVIDER = "azure";

/** Short-lived cookie that carries the post-sign-in destination across the round trip. */
export const SSO_NEXT_COOKIE = "abia_sso_next";

export type MicrosoftSsoConfig = {
  /** Directory (tenant) ID of the organisation's Microsoft 365. */
  tenantId: string;
  /** Lower-case email domains allowed in; empty means any address of the tenant. */
  allowedDomains: string[];
};

const TENANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Reads the configuration. Returns null when `MICROSOFT_SSO_TENANT_ID` is
 * missing or is not a tenant GUID: Microsoft sign-in then stays switched off,
 * rather than opening to every Microsoft account.
 */
export function getMicrosoftSsoConfig(): MicrosoftSsoConfig | null {
  const tenantId = (process.env.MICROSOFT_SSO_TENANT_ID ?? "").trim().toLowerCase();
  if (!TENANT_ID_PATTERN.test(tenantId)) return null;
  const allowedDomains = (process.env.MICROSOFT_SSO_ALLOWED_DOMAINS ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
  return { tenantId, allowedDomains };
}

export type MicrosoftAccountCheck = { ok: true } | { ok: false; reason: string };

/**
 * Decides whether a signed-in user may keep the session they just obtained
 * through Microsoft. It reads the Microsoft identity Supabase recorded from the
 * verified ID token (`identities[].identity_data`), never `user_metadata`,
 * which a user can edit.
 */
export function checkMicrosoftAccount(user: User, config: MicrosoftSsoConfig): MicrosoftAccountCheck {
  const identity = (user.identities ?? []).find((candidate) => candidate.provider === MICROSOFT_PROVIDER);
  if (!identity) {
    return { ok: false, reason: "This sign-in did not come from Microsoft. Use the Microsoft button or your password." };
  }

  const data = (identity.identity_data ?? {}) as Record<string, unknown>;
  const issuer = typeof data.iss === "string" ? data.iss.toLowerCase().replace(/\/+$/, "") : "";
  const customClaims = (data.custom_claims ?? {}) as Record<string, unknown>;
  const claimedTenant = typeof customClaims.tid === "string" ? customClaims.tid.toLowerCase() : "";

  const issuerMatches = issuer === `https://login.microsoftonline.com/${config.tenantId}/v2.0`;
  const tenantClaimMatches = claimedTenant === "" || claimedTenant === config.tenantId;
  if (!issuerMatches || !tenantClaimMatches) {
    return {
      ok: false,
      reason: "That Microsoft account is not part of the Abia State Government organisation. Sign in with your government work account.",
    };
  }

  if (config.allowedDomains.length > 0) {
    const email = (typeof data.email === "string" ? data.email : user.email ?? "").toLowerCase();
    const domain = email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : "";
    if (!domain || !config.allowedDomains.includes(domain)) {
      return {
        ok: false,
        reason: `Accounts at ${domain || "that address"} are not allowed to sign in here. Use your government work account.`,
      };
    }
  }

  return { ok: true };
}

/** Readable text for the errors Supabase or Microsoft send back to the callback. */
export function describeProviderError(error: string, description: string | null): string {
  const detail = (description ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (error === "access_denied") {
    return "Microsoft sign-in was cancelled, or your organisation did not allow it. Try again or use your password.";
  }
  return detail ? `Microsoft sign-in failed: ${detail}` : "Microsoft sign-in failed. Try again or use your password.";
}
