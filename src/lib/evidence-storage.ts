import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * Evidence photos. Server only.
 *
 * Production keeps them in a private S3 bucket (EVIDENCE_S3_BUCKET), under
 * `evidence/<result id>/<timestamp>-<file name>`. Nothing in the bucket is
 * public: the webapp reads the object and serves it at
 * GET /api/evidence/<result id>/<file name>.
 *
 * When EVIDENCE_S3_BUCKET is not set (local development) the same files go to
 * a folder on disk, EVIDENCE_DIR (default ./storage/evidence).
 *
 * `result_evidence.storage_path` holds `<result id>/<timestamp>-<file name>`
 * either way, so a database can move between the two.
 *
 * S3 credentials come from the AWS SDK's default chain (AWS_ACCESS_KEY_ID /
 * AWS_SECRET_ACCESS_KEY, or the server's instance role). Region:
 * AWS_S3_REGION, then AWS_REGION, then eu-west-1.
 */

export const MAX_EVIDENCE_BYTES = 15 * 1024 * 1024;

const S3_PREFIX = "evidence/";
const DEFAULT_REGION = "eu-west-1";

/** Image types evidence may be, by file extension. Deliberately no SVG (it can carry scripts). */
const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".avif": "image/avif",
};

const EXTENSION_FOR_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/avif": ".avif",
};

/** `<result id>/<file name>`: a UUID folder and one plain file name, nothing else. */
const STORAGE_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9._-]{1,200}$/i;

export function evidenceBucket(): string | null {
  return process.env.EVIDENCE_S3_BUCKET?.trim() || null;
}

export function evidenceRegion(): string {
  return process.env.AWS_S3_REGION?.trim() || process.env.AWS_REGION?.trim() || DEFAULT_REGION;
}

export function evidenceDir(): string {
  return resolve(process.env.EVIDENCE_DIR || join(process.cwd(), "storage", "evidence"));
}

/** Where evidence is kept, for messages and health checks. */
export function evidenceStoreLabel(): string {
  const bucket = evidenceBucket();
  return bucket ? `s3://${bucket}/${S3_PREFIX}` : evidenceDir();
}

export function isValidEvidencePath(storagePath: string): boolean {
  return STORAGE_PATH.test(storagePath) && !storagePath.includes("..") && evidenceContentType(storagePath) !== null;
}

/** The image type served for a storage path, or null when it is not an image we serve. */
export function evidenceContentType(storagePath: string): string | null {
  return CONTENT_TYPES[extname(storagePath).toLowerCase()] ?? null;
}

/**
 * Why an uploaded file cannot be evidence, or null when it can. `type` is the
 * browser's MIME type for the file.
 */
export function evidenceFileError(file: { name: string; type: string; size: number }): string | null {
  const label = file.name || "The file";
  if (!file.type.startsWith("image/")) return `"${label}" is not an image — evidence must be images.`;
  const known = EXTENSION_FOR_TYPE[file.type.toLowerCase()] ?? (CONTENT_TYPES[extname(file.name).toLowerCase()] ? "ok" : null);
  if (!known) return `"${label}" is not a supported image type. Use JPEG, PNG, WebP, GIF or HEIC.`;
  if (file.size > MAX_EVIDENCE_BYTES) return `"${label}" is larger than ${MAX_EVIDENCE_BYTES / 1024 / 1024} MB.`;
  return null;
}

/**
 * Storage path for a new upload: `<result id>/<timestamp>-<safe name>`. The
 * name always ends in an image extension, taken from the MIME type when the
 * original name has none, because the extension decides how it is served.
 */
export function newEvidencePath(resultId: string, fileName: string, mimeType = ""): string {
  let safeName = fileName.replace(/[^a-zA-Z0-9.\-_]/g, "_").replace(/\.{2,}/g, ".").slice(-120) || "evidence";
  if (!CONTENT_TYPES[extname(safeName).toLowerCase()]) {
    safeName += EXTENSION_FOR_TYPE[mimeType.toLowerCase()] ?? ".jpg";
  }
  return `${resultId}/${Date.now()}-${safeName}`;
}

/** Site-relative URL the webapp serves an evidence file from. */
export function evidenceUrl(storagePath: string): string {
  return `/api/evidence/${storagePath.split("/").map(encodeURIComponent).join("/")}`;
}

/* ------------------------------------------------------------------ */
/* S3                                                                  */
/* ------------------------------------------------------------------ */

let cachedClient: { region: string; client: S3Client } | null = null;

function s3(): S3Client {
  const region = evidenceRegion();
  if (cachedClient?.region !== region) cachedClient = { region, client: new S3Client({ region }) };
  return cachedClient.client;
}

function s3Key(storagePath: string): string {
  return S3_PREFIX + storagePath;
}

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404;
}

/* ------------------------------------------------------------------ */
/* Local disk                                                          */
/* ------------------------------------------------------------------ */

/** Absolute file path for a storage path, or null if it would leave the evidence folder. */
function diskPath(storagePath: string): string | null {
  const root = evidenceDir();
  const full = resolve(root, storagePath);
  return full.startsWith(root + sep) ? full : null;
}

/* ------------------------------------------------------------------ */
/* Save and read                                                       */
/* ------------------------------------------------------------------ */

export async function saveEvidenceFile(storagePath: string, bytes: Uint8Array): Promise<void> {
  if (!isValidEvidencePath(storagePath)) throw new Error("Invalid evidence path.");
  if (bytes.byteLength > MAX_EVIDENCE_BYTES) throw new Error("The evidence file is too large.");

  const bucket = evidenceBucket();
  if (bucket) {
    await s3().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: s3Key(storagePath),
        Body: bytes,
        ContentType: evidenceContentType(storagePath) ?? "application/octet-stream",
        // Never overwrite: paths are unique per upload.
        IfNoneMatch: "*",
      })
    );
    return;
  }

  const full = diskPath(storagePath);
  if (!full) throw new Error("Invalid evidence path.");
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes, { flag: "wx" });
}

export type EvidenceFile = {
  body: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number | null;
};

/** Opens an evidence image for streaming, or null when there is no such image. */
export async function openEvidenceFile(storagePath: string): Promise<EvidenceFile | null> {
  if (!isValidEvidencePath(storagePath)) return null;
  const contentType = evidenceContentType(storagePath)!;

  const bucket = evidenceBucket();
  if (bucket) {
    try {
      const object = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: s3Key(storagePath) }));
      if (!object.Body) return null;
      return {
        body: object.Body.transformToWebStream() as ReadableStream<Uint8Array>,
        contentType,
        contentLength: typeof object.ContentLength === "number" ? object.ContentLength : null,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  const full = diskPath(storagePath);
  if (!full) return null;
  try {
    const info = await stat(full);
    if (!info.isFile()) return null;
    return {
      body: Readable.toWeb(createReadStream(full)) as unknown as ReadableStream<Uint8Array>,
      contentType,
      contentLength: info.size,
    };
  } catch {
    return null;
  }
}
