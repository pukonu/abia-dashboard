import { NextResponse } from "next/server";
import { isDatabaseConfigured, queryOne } from "@/lib/db";

type UnsubscribeResult =
  | { status: 200; email: string }
  | { status: 400 | 404 | 503; title: string; message: string };

async function unsubscribe(req: Request): Promise<UnsubscribeResult> {
  const url = new URL(req.url);
  const token = url.searchParams.get("token")?.trim();

  if (!token || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
    return { status: 400, title: "Invalid unsubscribe link", message: "This unsubscribe link is not valid." };
  }

  if (!isDatabaseConfigured()) {
    return { status: 503, title: "Unavailable", message: "Subscriptions are temporarily unavailable." };
  }

  try {
    // Keeps the first unsubscribe time when the link is opened again.
    const row = await queryOne<{ email: string }>(
      `update digest_subscriptions
          set unsubscribed_at = coalesce(unsubscribed_at, now())
        where unsubscribe_token = $1
        returning email`,
      [token]
    );
    if (!row) {
      return { status: 404, title: "Not found", message: "We could not find a subscription for this link." };
    }
    return { status: 200, email: row.email };
  } catch (err) {
    console.error("Unsubscribe failed:", err instanceof Error ? err.message : err);
    return { status: 503, title: "Unavailable", message: "Subscriptions are temporarily unavailable. Please try again shortly." };
  }
}

/**
 * Unsubscribe from weekly digest emails by the link in the email.
 * GET /api/digest/unsubscribe?token=<uuid>
 */
export async function GET(req: Request) {
  const result = await unsubscribe(req);
  if (result.status !== 200) {
    return htmlResponse(result.status, result.title, result.message);
  }
  return htmlResponse(
    200,
    "Unsubscribed",
    `You have been unsubscribed from the Abia Scorecard Digest (${result.email}). You can resubscribe anytime at /subscribe.`
  );
}

/**
 * One-click unsubscribe (RFC 8058): mail clients POST to the URL in the
 * digest's List-Unsubscribe header, with the body "List-Unsubscribe=One-Click".
 * The token in the URL is the only credential, as for GET.
 * POST /api/digest/unsubscribe?token=<uuid>
 */
export async function POST(req: Request) {
  const result = await unsubscribe(req);
  const text = result.status === 200 ? "Unsubscribed" : result.message;
  return new NextResponse(text, {
    status: result.status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function htmlResponse(status: number, title: string, message: string) {
  const body = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} · Abia State Dashboard</title>
  <style>
    body { margin: 0; font-family: Georgia, Times, serif; background: #fafafa; color: #18181b; }
    main { max-width: 32rem; margin: 4rem auto; padding: 0 1.25rem; }
    h1 { font-size: 1.5rem; margin: 0 0 0.75rem; }
    p { font-family: Helvetica, Arial, sans-serif; font-size: 0.95rem; line-height: 1.55; color: #52525b; }
    a { color: #14683c; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${message}</p>
    <p><a href="/subscribe">Manage subscription</a> · <a href="/">Back to dashboard</a></p>
  </main>
</body>
</html>`;

  return new NextResponse(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
