import { NextResponse } from "next/server";

/**
 * Helpers for the JSON API the PWA and native app call (/api/auth/*,
 * /api/results/*). They authenticate with a bearer token, never cookies, so
 * any origin may call them.
 */

export const APP_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
  "Access-Control-Max-Age": "86400",
};

export function appJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { ...APP_CORS_HEADERS, "Cache-Control": "no-store" },
  });
}

export function appError(status: number, error: string): NextResponse {
  return appJson({ error }, status);
}

export function appPreflight(): NextResponse {
  return new NextResponse(null, { status: 204, headers: APP_CORS_HEADERS });
}

/** Public origin of this request, honouring the reverse proxy's forwarded headers. */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? url.protocol.replace(/:$/, "");
  return `${proto}://${host}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
