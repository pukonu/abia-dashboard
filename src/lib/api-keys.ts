import { createHash, randomBytes } from "node:crypto";
import { isMissingRelationError, query, queryOne } from "./db";
import { loadManageAccess, type ManageAccess } from "./manage-access";

/**
 * API keys for the publishing API (migration 22).
 *
 * A key acts on behalf of one Manage user and inherits that user's role and
 * MDA / LGA assignments. Only a SHA-256 hash is stored; the key is shown once
 * when it is created in Manage → API keys.
 */

const KEY_START = "abia_";

export interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** A new random key, the prefix shown in lists, and the hash to store. */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = KEY_START + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, 12), hash: hashApiKey(key) };
}

/** True when a query failed because the api_keys table has not been created yet (migration 22). */
export function isMissingApiKeysTable(err: unknown): boolean {
  return isMissingRelationError(err);
}

export interface ApiCaller {
  keyId: string;
  keyName: string;
  access: ManageAccess;
}

export type ApiAuthResult =
  | { ok: true; caller: ApiCaller }
  | { ok: false; status: number; code: string; message: string };

/** Resolves `Authorization: Bearer abia_…` to the key's user and their access. */
export async function authenticateApiKey(request: Request): Promise<ApiAuthResult> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) {
    return {
      ok: false,
      status: 401,
      code: "missing_api_key",
      message: "Send your API key in the Authorization header: Authorization: Bearer <key>.",
    };
  }
  const key = match[1];
  if (!key.startsWith(KEY_START)) {
    return { ok: false, status: 401, code: "invalid_api_key", message: "This is not a valid API key." };
  }

  let found: { id: string; user_id: string; name: string; revoked_at: string | null } | null;
  try {
    found = await queryOne("select id, user_id, name, revoked_at from api_keys where key_hash = $1", [hashApiKey(key)]);
  } catch (err) {
    if (isMissingApiKeysTable(err)) {
      return {
        ok: false,
        status: 503,
        code: "publishing_not_enabled",
        message: "The publishing API has not been switched on for this dashboard yet.",
      };
    }
    console.error("API key check failed:", err instanceof Error ? err.message : err);
    return { ok: false, status: 500, code: "server_error", message: "The API key could not be checked." };
  }
  if (!found) {
    return { ok: false, status: 401, code: "invalid_api_key", message: "This is not a valid API key." };
  }
  if (found.revoked_at) {
    return { ok: false, status: 401, code: "revoked_api_key", message: "This API key has been revoked." };
  }

  let access: ManageAccess;
  try {
    access = await loadManageAccess(found.user_id);
  } catch (err) {
    console.error("API key check failed:", err instanceof Error ? err.message : err);
    return { ok: false, status: 500, code: "server_error", message: "The API key could not be checked." };
  }
  // Best effort: a failed timestamp must not fail the request.
  await query("update api_keys set last_used_at = now() where id = $1", [found.id]).catch(() => undefined);

  return { ok: true, caller: { keyId: found.id, keyName: found.name, access } };
}
