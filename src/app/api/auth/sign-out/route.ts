import { bearerToken, revokeSession } from "@/lib/auth";
import { appJson, appPreflight } from "@/lib/app-api";

/** PWA / native sign-out: ends the bearer token's session. POST → { ok: true } */

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return appPreflight();
}

export async function POST(request: Request) {
  try {
    await revokeSession(bearerToken(request));
  } catch (err) {
    console.error("App sign-out failed:", err);
  }
  return appJson({ ok: true });
}
