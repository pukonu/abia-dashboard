import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from "node:crypto";

/**
 * "Sign in with Microsoft" (Office 365 / Microsoft Entra ID work accounts).
 *
 * The Entra app registration is multi-tenant ("All Microsoft account users"),
 * so Microsoft will issue an ID token to anyone with any Microsoft account.
 * Who is let in is therefore decided here, by configuration:
 *
 *   /login → Microsoft authorize (PKCE + state + nonce)
 *          → /auth/callback → code exchanged for an ID token, server to server
 *          → the ID token is verified here (signature, audience, issuer,
 *            nonce) and tested against the allow-lists (tenant IDs and/or
 *            verified email domains)
 *          → Supabase `signInWithIdToken` creates the same session a password
 *            sign-in creates.
 *
 * Supabase accepts an Azure ID token from any tenant as long as the audience
 * is the configured client ID, so the rule below is the one that counts.
 * Server only: this module reads the client secret.
 */

/** Name Supabase Auth gives the Microsoft provider. */
export const MICROSOFT_PROVIDER = "azure";

/** Short-lived httpOnly cookie that carries one sign-in attempt across the round trip. */
export const SSO_FLOW_COOKIE = "abia_sso_flow";
export const SSO_FLOW_MAX_AGE_SECONDS = 600;
export const SSO_CALLBACK_PATH = "/auth/callback";

/** Tenant ID Microsoft puts in tokens of personal accounts (outlook.com, hotmail.com, …). */
export const PERSONAL_ACCOUNTS_TENANT_ID = "9188040d-6c67-4c5b-b112-36a304b66dad";

export type MicrosoftSsoConfig = {
  /** Application (client) ID of the Entra app registration. */
  clientId: string;
  /** Client secret value of the app registration. Never logged, never sent to the browser. */
  clientSecret: string;
  /** Lower-case email domains allowed in; empty means the domain is not tested. */
  allowedDomains: string[];
  /** Lower-case tenant IDs allowed in; empty means the tenant is not tested. */
  allowedTenantIds: string[];
  /** Whether personal Microsoft accounts may sign in at all. Off unless explicitly enabled. */
  allowPersonalAccounts: boolean;
};

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const listFromEnv = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

/**
 * Reads the configuration. Returns null, which switches Microsoft sign-in off,
 * unless the client ID and secret are set AND at least one allow-list (email
 * domains or tenant IDs) is set. With no allow-list anyone with any Microsoft
 * account could sign in and create an account, so that is refused outright. A
 * malformed tenant ID also switches it off rather than silently loosening the rule.
 */
export function getMicrosoftSsoConfig(): MicrosoftSsoConfig | null {
  const clientId = (process.env.MICROSOFT_SSO_CLIENT_ID ?? "").trim().toLowerCase();
  const clientSecret = (process.env.MICROSOFT_SSO_CLIENT_SECRET ?? "").trim();
  if (!GUID_PATTERN.test(clientId) || !clientSecret) return null;

  const allowedDomains = listFromEnv(process.env.MICROSOFT_SSO_ALLOWED_DOMAINS).map((domain) => domain.replace(/^@/, ""));
  const allowedTenantIds = listFromEnv(process.env.MICROSOFT_SSO_ALLOWED_TENANT_IDS);
  if (allowedTenantIds.some((tenantId) => !GUID_PATTERN.test(tenantId))) return null;
  if (allowedDomains.length === 0 && allowedTenantIds.length === 0) return null;

  const allowPersonalAccounts = (process.env.MICROSOFT_SSO_ALLOW_PERSONAL_ACCOUNTS ?? "").trim().toLowerCase() === "true";
  return { clientId, clientSecret, allowedDomains, allowedTenantIds, allowPersonalAccounts };
}

/**
 * Microsoft sign-in address to use. `organizations` turns personal accounts
 * away at Microsoft's door; `common` is used only when they are allowed.
 */
function authority(config: MicrosoftSsoConfig): string {
  return `https://login.microsoftonline.com/${config.allowPersonalAccounts ? "common" : "organizations"}`;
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
  const url = new URL(`${authority(config)}/oauth2/v2.0/authorize`);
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
    response = await fetch(`${authority(config)}/oauth2/v2.0/token`, {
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

type IdTokenClaims = {
  iss?: unknown;
  aud?: unknown;
  tid?: unknown;
  nonce?: unknown;
  exp?: unknown;
  nbf?: unknown;
  email?: unknown;
  xms_edov?: unknown;
};

/** One of Microsoft's public signing keys, as published in its key set. */
export type MicrosoftSigningKey = { kid?: string; kty?: string; n?: string; e?: string; issuer?: string };

const SIGNING_KEYS_URL = "https://login.microsoftonline.com/common/discovery/v2.0/keys";
const SIGNING_KEYS_TTL_MS = 60 * 60 * 1000;
let signingKeysCache: { keys: MicrosoftSigningKey[]; fetchedAt: number } | null = null;

/** Microsoft's current signing keys, cached for an hour and refreshed early when an unknown key ID turns up. */
async function loadMicrosoftSigningKeys(forceRefresh: boolean): Promise<MicrosoftSigningKey[]> {
  const fresh = signingKeysCache && Date.now() - signingKeysCache.fetchedAt < SIGNING_KEYS_TTL_MS;
  // At most one early refresh a minute, so unknown key IDs cannot be used to hammer Microsoft.
  const mayRefresh = !signingKeysCache || Date.now() - signingKeysCache.fetchedAt > 60 * 1000;
  if (signingKeysCache && ((fresh && !forceRefresh) || !mayRefresh)) return signingKeysCache.keys;
  const response = await fetch(SIGNING_KEYS_URL, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`signing keys: http ${response.status}`);
  const body = (await response.json()) as { keys?: MicrosoftSigningKey[] };
  signingKeysCache = { keys: Array.isArray(body.keys) ? body.keys : [], fetchedAt: Date.now() };
  return signingKeysCache.keys;
}

function decodeJwtPart<T>(part: string): T | null {
  try {
    const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return value && typeof value === "object" ? (value as T) : null;
  } catch {
    return null;
  }
}

export type IdTokenCheck = { ok: true; email: string; tenantId: string } | { ok: false; reason: string };

const NOT_ALLOWED = "That Microsoft account is not allowed to sign in here. Use your government work account, or your password.";
const UNREADABLE = "Microsoft sign-in returned something this site could not verify. Try again, or use your password.";
const WRONG_SESSION = "That Microsoft sign-in does not belong to this browser session. Start again from this page.";

/**
 * Verifies an ID token and applies the app's rule, before any session exists.
 *
 * Verification, as Microsoft prescribes for a multi-tenant app: RS256
 * signature against Microsoft's published keys; audience is this app; issuer
 * is `https://login.microsoftonline.com/<tid>/v2.0` for the token's own `tid`
 * and is one the signing key may sign for; nonce answers this attempt; not
 * expired.
 *
 * The rule: personal accounts only if enabled; the tenant must be in the
 * tenant allow-list if one is set; the email domain must be in the domain
 * allow-list if one is set. Every list that is set must be satisfied.
 *
 * The email address must be one Microsoft vouches for (`xms_edov` true). In a
 * multi-tenant app the plain `email` claim can be set to anything by a foreign
 * tenant's administrator, which would defeat the domain list and, because
 * Supabase joins accounts by email address, could hand over an existing
 * account. So an unverified address is refused whatever lists are set.
 */
export async function verifyIdToken(
  idToken: string,
  config: MicrosoftSsoConfig,
  flow: SsoFlow,
  options: {
    nowSeconds?: number;
    /** Replaces the fetch of Microsoft's key set (tests). */
    loadKeys?: (forceRefresh: boolean) => Promise<MicrosoftSigningKey[]>;
  } = {}
): Promise<IdTokenCheck> {
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const loadKeys = options.loadKeys ?? loadMicrosoftSigningKeys;

  const parts = idToken.split(".");
  if (parts.length !== 3) return { ok: false, reason: UNREADABLE };
  const header = decodeJwtPart<{ alg?: unknown; kid?: unknown }>(parts[0]);
  const claims = decodeJwtPart<IdTokenClaims>(parts[1]);
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string") {
    return { ok: false, reason: UNREADABLE };
  }

  let signingKey: MicrosoftSigningKey | undefined;
  try {
    signingKey = (await loadKeys(false)).find((key) => key.kid === header.kid);
    if (!signingKey) signingKey = (await loadKeys(true)).find((key) => key.kid === header.kid);
  } catch {
    return { ok: false, reason: "Microsoft could not be reached to verify the sign-in. Try again shortly, or use your password." };
  }
  if (!signingKey || signingKey.kty !== "RSA" || !signingKey.n || !signingKey.e) return { ok: false, reason: UNREADABLE };
  let signatureValid = false;
  try {
    const publicKey = createPublicKey({ key: { kty: "RSA", n: signingKey.n, e: signingKey.e }, format: "jwk" });
    signatureValid = verifySignature(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`),
      publicKey,
      Buffer.from(parts[2], "base64url")
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) return { ok: false, reason: UNREADABLE };

  const audiences = (Array.isArray(claims.aud) ? claims.aud : [claims.aud]).map((aud) => String(aud).toLowerCase());
  if (!audiences.includes(config.clientId)) return { ok: false, reason: UNREADABLE };

  const tenantId = typeof claims.tid === "string" ? claims.tid.toLowerCase() : "";
  const issuer = typeof claims.iss === "string" ? claims.iss : "";
  if (!GUID_PATTERN.test(tenantId) || issuer !== `https://login.microsoftonline.com/${tenantId}/v2.0`) {
    return { ok: false, reason: UNREADABLE };
  }
  // Each key says which issuers it may sign for: every tenant, or the personal-accounts tenant only.
  if (!signingKey.issuer || signingKey.issuer.replace("{tenantid}", tenantId) !== issuer) {
    return { ok: false, reason: UNREADABLE };
  }

  if (typeof claims.nonce !== "string" || claims.nonce !== sha256Hex(flow.nonce)) return { ok: false, reason: WRONG_SESSION };
  if (typeof claims.exp !== "number" || claims.exp < nowSeconds - 300) {
    return { ok: false, reason: "That Microsoft sign-in has expired. Start again from this page." };
  }
  if (typeof claims.nbf === "number" && claims.nbf > nowSeconds + 300) return { ok: false, reason: UNREADABLE };

  const isPersonal = tenantId === PERSONAL_ACCOUNTS_TENANT_ID;
  if (isPersonal && !config.allowPersonalAccounts) {
    return { ok: false, reason: "Personal Microsoft accounts cannot sign in here. Use your government work account, or your password." };
  }
  if (config.allowedTenantIds.length > 0 && !isPersonal && !config.allowedTenantIds.includes(tenantId)) {
    return { ok: false, reason: NOT_ALLOWED };
  }

  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email.includes("@")) {
    return {
      ok: false,
      reason:
        "Your Microsoft account has no email address on it, which this site needs. Ask your IT administrator to add one, or use your password.",
    };
  }
  const emailVerified = claims.xms_edov === true || claims.xms_edov === "true" || claims.xms_edov === "1";
  if (!emailVerified) {
    if (claims.xms_edov === undefined) {
      console.error("Microsoft sign-in: the ID token has no xms_edov claim. Add the optional claim to the app registration (README, Setting up Microsoft sign-in).");
    }
    return {
      ok: false,
      reason:
        "Microsoft did not confirm that your email address belongs to your organisation, so this site cannot accept it. Use your password and tell the administrator.",
    };
  }
  if (config.allowedDomains.length > 0) {
    const domain = email.slice(email.lastIndexOf("@") + 1);
    if (!config.allowedDomains.includes(domain)) {
      return { ok: false, reason: `Accounts at ${domain} are not allowed to sign in here. Use your government work account, or your password.` };
    }
  }
  return { ok: true, email, tenantId };
}

/** Readable text for the errors Microsoft sends back to the callback. */
export function describeProviderError(error: string, description: string | null): string {
  const code = /AADSTS\d+/.exec(description ?? "")?.[0] ?? "";
  // The person's own organisation has to approve the app before its staff can use it.
  if (["AADSTS65001", "AADSTS90094", "AADSTS900941", "AADSTS650052", "AADSTS50105"].includes(code)) {
    return "Your organisation's Microsoft administrator has to approve the Abia Dashboard app before you can sign in with Microsoft. Use your password meanwhile.";
  }
  // The account is of a kind this sign-in does not take (for example a personal account).
  if (["AADSTS50020", "AADSTS500208", "AADSTS50177", "AADSTS50178", "AADSTS9002346"].includes(code)) return NOT_ALLOWED;
  if (error === "access_denied") {
    return "Microsoft sign-in was cancelled, or your organisation did not allow it. Try again or use your password.";
  }
  return `Microsoft sign-in failed${code ? ` (${code})` : ""}. Try again or use your password.`;
}
