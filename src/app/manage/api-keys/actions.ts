"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { generateApiKey, isMissingApiKeysTable } from "@/lib/api-keys";
import { loadManageAccess, requireSuperAdmin } from "@/lib/manage-access";
import { getAdminClient } from "@/lib/supabase-admin";

const PAGE = "/manage/api-keys";

export type CreateKeyState = {
  /** the new key — returned once, never stored or shown again */
  key?: string;
  name?: string;
  error?: string;
};

export async function createApiKey(_previous: CreateKeyState, formData: FormData): Promise<CreateKeyState> {
  await requireSuperAdmin(PAGE);
  const admin = getAdminClient();
  if (!admin) return { error: "SUPABASE_SERVICE_ROLE_KEY is not set, so API keys cannot be created." };

  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  const userId = String(formData.get("user_id") ?? "").trim();
  if (!name) return { error: "Give the key a name that says which system will use it." };
  if (!userId) return { error: "Choose the account this key acts for." };

  const access = await loadManageAccess(admin, userId);
  if (access.role === "guest") {
    return { error: "That account is view-only. Give it a role in Manage users before issuing a key." };
  }

  const { key, prefix, hash } = generateApiKey();
  const { error } = await admin.from("api_keys").insert({ user_id: userId, name, key_prefix: prefix, key_hash: hash });
  if (error) {
    return {
      error: isMissingApiKeysTable(error.message)
        ? "The api_keys table does not exist yet. Apply migration 22 (yarn db:deploy), then try again."
        : `Could not create the key: ${error.message}`,
    };
  }

  revalidatePath(PAGE);
  return { key, name };
}

export async function revokeApiKey(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const admin = getAdminClient();
  if (!admin) redirect(`${PAGE}?err=${encodeURIComponent("SUPABASE_SERVICE_ROLE_KEY is not set.")}`);

  const id = String(formData.get("id") ?? "").trim();
  if (!id) redirect(`${PAGE}?err=${encodeURIComponent("Missing key id.")}`);

  const { error } = await admin
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .is("revoked_at", null);
  if (error) redirect(`${PAGE}?err=${encodeURIComponent(`Could not revoke the key: ${error.message}`)}`);

  revalidatePath(PAGE);
  redirect(`${PAGE}?msg=${encodeURIComponent("Key revoked. Systems using it can no longer publish.")}`);
}
