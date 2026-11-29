import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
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

/** True when the api_keys table has not been created yet (migration 22). */
export function isMissingApiKeysTable(message: string): boolean {
  return /api_keys|schema cache|does not exist|Could not find the table/i.test(message);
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
export async function authenticateApiKey(request: Request, admin: SupabaseClient): Promise<ApiAuthResult> {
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

  const found = await admin
    .from("api_keys")
    .select("id, user_id, name, revoked_at")
    .eq("key_hash", hashApiKey(key))
    .maybeSingle();
  if (found.error) {
    if (isMissingApiKeysTable(found.error.message)) {
      return {
        ok: false,
        status: 503,
        code: "publishing_not_enabled",
        message: "The publishing API has not been switched on for this dashboard yet.",
      };
    }
    return { ok: false, status: 500, code: "server_error", message: "The API key could not be checked." };
  }
  if (!found.data) {
    return { ok: false, status: 401, code: "invalid_api_key", message: "This is not a valid API key." };
  }
  if (found.data.revoked_at) {
    return { ok: false, status: 401, code: "revoked_api_key", message: "This API key has been revoked." };
  }

  const access = await loadManageAccess(admin, found.data.user_id);
  // Best effort: a failed timestamp must not fail the request.
  await admin
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", found.data.id)
    .then(
      () => undefined,
      () => undefined
    );

  return { ok: true, caller: { keyId: found.data.id, keyName: found.data.name, access } };
}
