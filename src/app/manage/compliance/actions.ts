"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getServerUser, userLabel } from "@/lib/auth";
import { COMPLIANCE_LABEL, isComplianceStatus } from "@/lib/compliance";
import { query } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/manage-access";

const PAGE = "/manage/compliance";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function back(kind: "msg" | "err", message: string, anchor = ""): never {
  redirect(`${PAGE}?${kind}=${encodeURIComponent(message)}${anchor}`);
}

/** Sets one agency's compliance stage, recording who set it and when. */
export async function setAgencyCompliance(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = String(formData.get("id") ?? "");
  const status = formData.get("status");
  if (!UUID.test(id)) back("err", "Unknown agency.");
  if (!isComplianceStatus(status)) back("err", "Choose Not complied, In progress or Verified.", `#mda-${id}`);

  const user = await getServerUser();
  const by = user ? userLabel(user) : null;

  let name: string | null = null;
  let error: string | null = null;
  try {
    const rows = await query<{ name: string }>(
      `update mdas
          set compliance_status = $2, compliance_updated_at = now(), compliance_updated_by = $3
        where id = $1
        returning name`,
      [id, status, by]
    );
    name = rows[0]?.name ?? null;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  // back() redirects by throwing, so it is never called inside the try.
  if (error) back("err", `Could not save: ${error}`, `#mda-${id}`);
  if (!name) back("err", "That agency no longer exists.");

  revalidatePath(PAGE);
  back("msg", `${name} is now ${COMPLIANCE_LABEL[status].toLowerCase()}.`, `#mda-${id}`);
}
