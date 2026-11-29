import { NextResponse } from "next/server";
import { DATA_UNAVAILABLE_MESSAGE } from "./types";

/**
 * Shared response helpers for the public API under /api/v1.
 *
 * Read endpoints are open to any origin and briefly cached. Errors always
 * have the same shape: { error: { code, message } }.
 */

export const API_VERSION = "v1";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
  "Access-Control-Max-Age": "86400",
};

/** Shared-cache for a minute so many readers do not each hit the database. */
const READ_CACHE = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";

export function apiOptions() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export function apiJson(body: unknown, init?: { status?: number; cache?: boolean }) {
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: { ...CORS_HEADERS, "Cache-Control": init?.cache ? READ_CACHE : "no-store" },
  });
}

export function apiError(status: number, code: string, message: string) {
  return apiJson({ error: { code, message } }, { status });
}

/**
 * The answer when a read endpoint could not load its data: 503 when the
 * database is unreachable (try again later), otherwise a 500 with `message`.
 */
export function apiLoadError(err: unknown, message: string) {
  if (err instanceof Error && err.name === "DataUnavailableError") {
    const res = apiError(503, "data_unavailable", DATA_UNAVAILABLE_MESSAGE);
    res.headers.set("Retry-After", "120");
    return res;
  }
  return apiError(500, "server_error", message);
}

/** Public origin of the dashboard, for links in responses. No trailing slash. */
export function publicOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (configured && !/localhost|127\.0\.0\.1/.test(configured)) return configured;
  return new URL(request.url).origin;
}

function csvCell(value: unknown): string {
  if (value == null) return "";
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function apiCsv(filename: string, header: string[], rows: unknown[][]) {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return new NextResponse(lines.join("\r\n") + "\r\n", {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": READ_CACHE,
    },
  });
}
