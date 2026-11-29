import { getBearerUser } from "@/lib/auth";
import { appError, appJson, appPreflight, isUuid, requestOrigin } from "@/lib/app-api";
import { queryOne } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { evidenceFileError, MAX_EVIDENCE_BYTES } from "@/lib/evidence-storage";
import { canEnterResults, loadManageAccess, resultWriteChecker } from "@/lib/manage-access";
import { storeEvidence } from "@/lib/result-store";

/**
 * Evidence photo for a result, from the PWA / native app.
 *
 * POST multipart/form-data (Authorization: Bearer <token>)
 *   file: the image; caption?: text
 *   → { evidence: { id, resultId, storagePath, caption, url } }
 */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return appPreflight();
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getBearerUser(request).catch(() => null);
  if (!user) return appError(401, "Please sign in to upload evidence.");

  const { id: resultId } = await params;
  if (!isUuid(resultId)) return appError(400, "Invalid result id.");

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return appError(400, "Attach an image as the `file` field.");
  if (file.size > MAX_EVIDENCE_BYTES) {
    return appError(413, `"${file.name}" is larger than ${MAX_EVIDENCE_BYTES / 1024 / 1024} MB.`);
  }
  const invalid = evidenceFileError(file);
  if (invalid) return appError(400, invalid);
  const captionRaw = form?.get("caption");
  const caption = typeof captionRaw === "string" && captionRaw.trim() ? captionRaw.trim() : null;

  try {
    const result = await queryOne<{ indicator_id: string; entity_id: string | null; lga_id: string | null }>(
      "select indicator_id, entity_id, lga_id from results where id = $1",
      [resultId]
    );
    if (!result) return appError(404, "This result no longer exists.");
    const access = await loadManageAccess(user.id);
    const allowed =
      canEnterResults(access) &&
      (await resultWriteChecker(access)({
        indicatorId: result.indicator_id,
        entityId: result.entity_id,
        lgaId: result.lga_id,
      }));
    if (!allowed) {
      return appError(403, "Your account is not allowed to add evidence to this result.");
    }

    const stored = await storeEvidence(
      resultId,
      { name: file.name || "evidence.jpg", type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
      caption
    );
    revalidatePath("/", "layout");
    return appJson({
      evidence: {
        id: stored.id,
        resultId: stored.result_id,
        storagePath: stored.storage_path,
        caption: stored.caption,
        url: `${requestOrigin(request)}${stored.url}`,
      },
    });
  } catch (err) {
    console.error("Evidence upload failed:", err);
    return appError(500, "Could not store the evidence image. Please try again.");
  }
}
