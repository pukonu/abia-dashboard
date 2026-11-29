"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { generateApiKey, isMissingApiKeysTable } from "@/lib/api-keys";
import { query, queryOne } from "@/lib/db";
import { loadManageAccess, requireSuperAdmin } from "@/lib/manage-access";

const PAGE = "/manage/api-keys";

export type CreateKeyState = {
  /** the new key — returned once, never stored or shown again */
  key?: string;
  name?: string;
  error?: string;
};

export async function createApiKey(_previous: CreateKeyState, formData: FormData): Promise<CreateKeyState> {
  await requireSuperAdmin(PAGE);
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  const userId = String(formData.get("user_id") ?? "").trim();
  if (!name) return { error: "Give the key a name that says which system will use it." };
  if (!userId) return { error: "Choose the account this key acts for." };

  const { key, prefix, hash } = generateApiKey();
  try {
    const account = /^[0-9a-f-]{36}$/i.test(userId)
      ? await queryOne<{ id: string }>("select id from app_users where id = $1", [userId])
      : null;
    if (!account) return { error: "Choose the account this key acts for." };
    const access = await loadManageAccess(userId);
    if (access.role === "guest") {
      return { error: "That account is view-only. Give it a role in Manage users before issuing a key." };
    }
    await query("insert into api_keys (user_id, name, key_prefix, key_hash) values ($1, $2, $3, $4)", [
      userId,
      name,
      prefix,
      hash,
    ]);
  } catch (error) {
    return {
      error: isMissingApiKeysTable(error)
        ? "The api_keys table does not exist yet. Apply the database migrations (yarn db:deploy), then try again."
        : `Could not create the key: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  revalidatePath(PAGE);
  return { key, name };
}

export async function revokeApiKey(formData: FormData) {
  await requireSuperAdmin(PAGE);

  const id = String(formData.get("id") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect(`${PAGE}?err=${encodeURIComponent("Missing key id.")}`);

  let failure: string | null = null;
  try {
    await query("update api_keys set revoked_at = now() where id = $1 and revoked_at is null", [id]);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (failure) redirect(`${PAGE}?err=${encodeURIComponent(`Could not revoke the key: ${failure}`)}`);

  revalidatePath(PAGE);
  redirect(`${PAGE}?msg=${encodeURIComponent("Key revoked. Systems using it can no longer publish.")}`);
}
