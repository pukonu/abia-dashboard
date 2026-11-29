import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * "Sign in with Microsoft" (Office 365 / Microsoft Entra ID work accounts).
 *
 * The dashboard runs Microsoft's authorization-code flow itself, so Microsoft
 * sends people back to this site (`/auth/callback`), not to Supabase:
 *
 *   /login → Microsoft authorize (one tenant, PKCE + state + nonce)
 *          → /auth/callback → code exchanged for an ID token, server to server
 *          → the ID token is checked here (tenant, audience, nonce, domain)
 *          → Supabase `signInWithIdToken` verifies its signature and creates
 *            the same session a password sign-in creates.
 *
 * Supabase accepts an Azure ID token from any tenant as long as the audience
 * is the configured client ID, so the tenant rule below is the one that counts.
 * Server only: this module reads the client secret.
 */

/** Name Supabase Auth gives the Microsoft provider. */
export const MICROSOFT_PROVIDER = "azure";

/** Short-lived httpOnly cookie that carries one sign-in attempt across the round trip. */
export const SSO_FLOW_COOKIE = "abia_sso_flow";
export const SSO_FLOW_MAX_AGE_SECONDS = 600;
export const SSO_CALLBACK_PATH = "/auth/callback";

export type MicrosoftSsoConfig = {
  /** Directory (tenant) ID of the organisation's Microsoft 365. */
  tenantId: string;
  /** Application (client) ID of the Entra app registration. */
  clientId: string;
  /** Client secret value of the app registration. Never logged, never sent to the browser. */
  clientSecret: string;
  /** Lower-case email domains allowed in; empty means any address of the tenant. */
  allowedDomains: string[];
};

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Reads the configuration. Returns null unless the tenant ID, client ID and
 * client secret are all present and well formed: Microsoft sign-in then stays
 * switched off, rather than half working or opening to every Microsoft account.
 */
export function getMicrosoftSsoConfig(): MicrosoftSsoConfig | null {
  const tenantId = (process.env.MICROSOFT_SSO_TENANT_ID ?? "").trim().toLowerCase();
  const clientId = (process.env.MICROSOFT_SSO_CLIENT_ID ?? "").trim().toLowerCase();
  const clientSecret = (process.env.MICROSOFT_SSO_CLIENT_SECRET ?? "").trim();
  if (!GUID_PATTERN.test(tenantId) || !GUID_PATTERN.test(clientId) || !clientSecret) return null;
  const allowedDomains = (process.env.MICROSOFT_SSO_ALLOWED_DOMAINS ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
  return { tenantId, clientId, clientSecret, allowedDomains };
}

/** What one sign-in attempt has to remember between leaving for Microsoft and coming back. */
export type SsoFlow = {
  /** Echoed back by Microsoft; proves the callback belongs to this browser's attempt. */
  state: string;
  /** PKCE code verifier; its hash went to Microsoft, the verifier redeems the code. */
  verifier: string;
  /** Raw nonce. Microsoft is sent its SHA-256, which is what Supabase expects to find in the token. */
  nonce: string;
  /** Where to go inside the Manage console afterwards. */
  next: string;
  /** Exact redirect URI used, which the code exchange must repeat. */
  redirectUri: string;
};

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const sha256Base64Url = (value: string) => createHash("sha256").update(value).digest("base64url");
const randomToken = () => randomBytes(32).toString("base64url");

/** Starts an attempt: fresh state, PKCE verifier and nonce, and the Microsoft URL to send the browser to. */
export function beginSsoFlow(
  config: MicrosoftSsoConfig,
  origin: string,
  next: string
): { flow: SsoFlow; authorizeUrl: string } {
  const flow: SsoFlow = {
    state: randomToken(),
    verifier: randomToken(),
    nonce: randomToken(),
    next,
    redirectUri: `${origin}${SSO_CALLBACK_PATH}`,
  };
  const url = new URL(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/authorize`);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    redirect_uri: flow.redirectUri,
    // `query` so the return is a top-level GET, which carries the SameSite=Lax flow cookie.
    response_mode: "query",
    scope: "openid email profile",
    state: flow.state,
    nonce: sha256Hex(flow.nonce),
    code_challenge: sha256Base64Url(flow.verifier),
    code_challenge_method: "S256",
    // The account picker lets people on a shared PC choose who they are.
    prompt: "select_account",
  }).toString();
  return { flow, authorizeUrl: url.toString() };
}

export function encodeSsoFlow(flow: SsoFlow): string {
  return Buffer.from(JSON.stringify(flow)).toString("base64url");
}

export function decodeSsoFlow(value: string | undefined): SsoFlow | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<SsoFlow>;
    const fields = [parsed.state, parsed.verifier, parsed.nonce, parsed.next, parsed.redirectUri];
    if (fields.some((field) => typeof field !== "string" || field.length === 0)) return null;
    return parsed as SsoFlow;
  } catch {
    return null;
  }
}

/** Constant-time comparison of the state Microsoft returned with the one in the cookie. */
export function stateMatches(flow: SsoFlow, returned: string | null): boolean {
  if (!returned) return false;
  const expected = Buffer.from(flow.state);
  const actual = Buffer.from(returned);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type CodeExchange = { ok: true; idToken: string } | { ok: false; reason: string };

/**
 * Redeems the authorization code at Microsoft's token endpoint, server to
 * server, with the client secret and the PKCE verifier. Only Microsoft's error
 * code is logged; the code, the secret and the tokens never are.
 */
export async function exchangeCodeForIdToken(
  config: MicrosoftSsoConfig,
  flow: SsoFlow,
  code: string
): Promise<CodeExchange> {
  let response: Response;
  try {
    response = await fetch(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: flow.redirectUri,
        code_verifier: flow.verifier,
        scope: "openid email profile",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { ok: false, reason: "Microsoft could not be reached to finish sign-in. Try again shortly, or use your password." };
  }

  const body = (await response.json().catch(() => null)) as
    | { id_token?: unknown; error?: unknown; error_codes?: unknown }
    | null;
  if (!response.ok || !body || typeof body.id_token !== "string") {
    const error = typeof body?.error === "string" ? body.error : `http_${response.status}`;
    const codes = Array.isArray(body?.error_codes) ? body.error_codes.join(",") : "";
    console.error(`Microsoft sign-in: token endpoint refused the code (${error}${codes ? `; AADSTS ${codes}` : ""}).`);
    if (error === "invalid_client" || error === "unauthorized_client") {
      return {
        ok: false,
        reason:
          "Microsoft did not accept this site's sign-in credentials (the client secret may have expired). Use your password and tell the administrator.",
      };
    }
    if (error === "invalid_grant") {
      return { ok: false, reason: "That Microsoft sign-in has expired or was already used. Start again from this page." };
    }
    return { ok: false, reason: "Microsoft sign-in could not be completed. Try again, or use your password." };
  }
  return { ok: true, idToken: body.id_token };
}

export type IdTokenClaims = {
  iss?: unknown;
  aud?: unknown;
  tid?: unknown;
  nonce?: unknown;
  exp?: unknown;
  email?: unknown;
  preferred_username?: unknown;
};

function decodeIdTokenClaims(idToken: string): IdTokenClaims | null {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    return claims && typeof claims === "object" ? (claims as IdTokenClaims) : null;
  } catch {
    return null;
  }
}

export type IdTokenCheck = { ok: true; email: string } | { ok: false; reason: string };

const NOT_THIS_ORGANISATION =
  "That Microsoft account is not part of the Abia State Government organisation. Sign in with your government work account.";

/**
 * Applies the app's rule to an ID token before any session exists: it must be
 * for this app, from the configured tenant, answering this attempt's nonce,
 * unexpired, and (if domains are configured) from an allowed email domain.
 *
 * The token came straight from Microsoft's token endpoint over TLS, and
 * Supabase verifies its signature before creating a session, so this reads the
 * claims without re-verifying the signature.
 */
export function checkIdToken(
  idToken: string,
  config: MicrosoftSsoConfig,
  flow: SsoFlow,
  nowSeconds = Math.floor(Date.now() / 1000)
): IdTokenCheck {
  const claims = decodeIdTokenClaims(idToken);
  const unreadable = "Microsoft sign-in returned something this site could not read. Try again, or use your password.";
  if (!claims) return { ok: false, reason: unreadable };

  const audiences = (Array.isArray(claims.aud) ? claims.aud : [claims.aud]).map((aud) => String(aud).toLowerCase());
  if (!audiences.includes(config.clientId)) return { ok: false, reason: unreadable };

  const issuer = typeof claims.iss === "string" ? claims.iss.toLowerCase().replace(/\/+$/, "") : "";
  const tenant = typeof claims.tid === "string" ? claims.tid.toLowerCase() : "";
  if (issuer !== `https://login.microsoftonline.com/${config.tenantId}/v2.0` || tenant !== config.tenantId) {
    return { ok: false, reason: NOT_THIS_ORGANISATION };
  }

  if (typeof claims.nonce !== "string" || claims.nonce !== sha256Hex(flow.nonce)) {
    return { ok: false, reason: "That Microsoft sign-in does not belong to this browser session. Start again from this page." };
  }
  if (typeof claims.exp !== "number" || claims.exp < nowSeconds - 300) {
    return { ok: false, reason: "That Microsoft sign-in has expired. Start again from this page." };
  }

  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email.includes("@")) {
    return {
      ok: false,
      reason:
        "Your Microsoft account has no email address on it, which this site needs. Ask your IT administrator to add one, or use your password.",
    };
  }
  if (config.allowedDomains.length > 0) {
    const domain = email.slice(email.lastIndexOf("@") + 1);
    if (!config.allowedDomains.includes(domain)) {
      return { ok: false, reason: `Accounts at ${domain} are not allowed to sign in here. Use your government work account.` };
    }
  }
  return { ok: true, email };
}

/** Readable text for the errors Microsoft sends back to the callback. */
export function describeProviderError(error: string, description: string | null): string {
  if (error === "access_denied") {
    return "Microsoft sign-in was cancelled, or your organisation did not allow it. Try again or use your password.";
  }
  // AADSTS50020 and friends: the account is from a directory other than the configured tenant.
  if (/AADSTS(50020|500208|90072|50177|50178)/.test(description ?? "")) return NOT_THIS_ORGANISATION;
  const code = /AADSTS\d+/.exec(description ?? "")?.[0];
  return `Microsoft sign-in failed${code ? ` (${code})` : ""}. Try again or use your password.`;
}
