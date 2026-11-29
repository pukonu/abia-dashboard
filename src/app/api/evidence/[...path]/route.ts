import { NextResponse } from "next/server";
import { openEvidenceFile } from "@/lib/evidence-storage";

/**
 * Serves evidence images, which are public like the rest of the dashboard's
 * published results. The files themselves sit in a private S3 bucket (or on
 * local disk in development); this route streams them out.
 *
 * GET /api/evidence/<result id>/<file name>
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Next may hand over segments already decoded; decode once more only when that is safe. */
function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function notFound() {
  return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  // Exactly <result id>/<file name>; openEvidenceFile checks the shape and the image type.
  if (path.length !== 2) return notFound();
  const storagePath = path.map(safeDecode).join("/");

  let file: Awaited<ReturnType<typeof openEvidenceFile>>;
  try {
    file = await openEvidenceFile(storagePath);
  } catch (err) {
    console.error("Evidence could not be read:", err instanceof Error ? err.message : err);
    return new NextResponse("Evidence is temporarily unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  if (!file) return notFound();

  return new NextResponse(file.body, {
    headers: {
      "Content-Type": file.contentType,
      ...(file.contentLength != null ? { "Content-Length": String(file.contentLength) } : {}),
      // Paths are unique per upload (timestamped), so a file never changes.
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
