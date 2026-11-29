/**
 * Transactional email via Amazon SES (weekly digest + attachments).
 *
 * Uses the SES API v2 `SendEmail` operation with "simple" content, which takes
 * the PDF attachment directly (no hand-built MIME message).
 *
 * Credentials, in order:
 *   1. SES_ACCESS_KEY_ID + SES_SECRET_ACCESS_KEY: for AWS Amplify, which does
 *      not allow custom environment variables whose names start with "AWS".
 *   2. AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY: read by the AWS SDK's default
 *      credential chain (the EC2 host's .env.production, or local .env).
 *
 * Region: SES_REGION, then AWS_SES_REGION, then AWS_REGION / AWS_DEFAULT_REGION,
 * then eu-west-1.
 *
 * EMAIL_DRY_RUN=true builds every message but sends none (for trying the
 * digest out on a developer machine): each message is logged as one line with
 * its recipient and subject, and Manage → Digests says the mode is on.
 */
import { SESv2Client, SendEmailCommand, type SendEmailCommandInput } from "@aws-sdk/client-sesv2";

const DEFAULT_FROM = "Abia State Executive Dashboard <noreply@abiaworkspace.com>";
const DEFAULT_SES_REGION = "eu-west-1";

export const EMAIL_NOT_CONFIGURED =
  "Amazon SES credentials are not configured (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, or SES_ACCESS_KEY_ID / SES_SECRET_ACCESS_KEY on Amplify).";

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

type SesCredentials =
  | { kind: "explicit"; accessKeyId: string; secretAccessKey: string }
  | { kind: "default-chain" };

function sesCredentials(): SesCredentials | null {
  const accessKeyId = env("SES_ACCESS_KEY_ID");
  const secretAccessKey = env("SES_SECRET_ACCESS_KEY");
  if (accessKeyId && secretAccessKey) {
    return { kind: "explicit", accessKeyId, secretAccessKey };
  }
  if (env("AWS_ACCESS_KEY_ID") && env("AWS_SECRET_ACCESS_KEY")) {
    return { kind: "default-chain" };
  }
  return null;
}

export function sesRegion(): string {
  return (
    env("SES_REGION") ??
    env("AWS_SES_REGION") ??
    env("AWS_REGION") ??
    env("AWS_DEFAULT_REGION") ??
    DEFAULT_SES_REGION
  );
}

/** True when EMAIL_DRY_RUN is on: messages are built and logged, never sent. */
export function isEmailDryRun(): boolean {
  return env("EMAIL_DRY_RUN")?.toLowerCase() === "true";
}

export function isEmailConfigured(): boolean {
  return isEmailDryRun() || sesCredentials() !== null;
}

export function digestFromEmail(): string {
  return process.env.DIGEST_FROM_EMAIL?.trim() || DEFAULT_FROM;
}

export function appBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  }
  if (process.env.VERCEL_URL) {
    const host = process.env.VERCEL_URL.replace(/\/$/, "");
    return host.startsWith("http") ? host : `https://${host}`;
  }
  return "http://localhost:7401";
}

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * With `contentId`, the file is embedded inline and the HTML can show it as
   * `<img src="cid:<contentId>">`, so it appears without loading remote images.
   */
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string; contentId?: string }>;
  /**
   * https URL that unsubscribes this recipient on both GET and POST. Sets the
   * List-Unsubscribe and List-Unsubscribe-Post (RFC 8058 one-click) headers.
   */
  unsubscribeUrl?: string;
};

/** Build the SES v2 SendEmail request. Pure: no network, no credentials. */
export function buildSendEmailInput(opts: EmailMessage): SendEmailCommandInput {
  return {
    FromEmailAddress: digestFromEmail(),
    Destination: { ToAddresses: [opts.to] },
    Content: {
      Simple: {
        Subject: { Data: opts.subject, Charset: "UTF-8" },
        Body: {
          Text: { Data: opts.text, Charset: "UTF-8" },
          Html: { Data: opts.html, Charset: "UTF-8" },
        },
        ...(opts.unsubscribeUrl
          ? {
              Headers: [
                { Name: "List-Unsubscribe", Value: `<${opts.unsubscribeUrl}>` },
                { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
              ],
            }
          : {}),
        ...(opts.attachments?.length
          ? {
              Attachments: opts.attachments.map((a) => ({
                FileName: a.filename,
                // The SDK base64-encodes the bytes on the wire.
                RawContent: new Uint8Array(a.content),
                ContentType: a.contentType ?? "application/pdf",
                ...(a.contentId
                  ? { ContentDisposition: "INLINE" as const, ContentId: a.contentId }
                  : { ContentDisposition: "ATTACHMENT" as const }),
                ContentTransferEncoding: "BASE64" as const,
              })),
            }
          : {}),
      },
    },
  };
}

let cached: { key: string; client: SESv2Client } | null = null;

function sesClient(creds: SesCredentials): SESv2Client {
  const region = sesRegion();
  const key = creds.kind === "explicit" ? `${region}:${creds.accessKeyId}` : `${region}:default`;
  if (cached?.key !== key) {
    cached = {
      key,
      client: new SESv2Client({
        region,
        ...(creds.kind === "explicit"
          ? { credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey } }
          : {}),
      }),
    };
  }
  return cached.client;
}

export async function sendEmail(
  opts: EmailMessage
): Promise<{ ok: true; dryRun?: boolean } | { ok: false; error: string }> {
  if (isEmailDryRun()) {
    const input = buildSendEmailInput(opts);
    console.log(
      `[email dry run] to=${input.Destination?.ToAddresses?.join(",")} subject=${JSON.stringify(opts.subject)} ` +
        `attachments=${opts.attachments?.length ?? 0} unsubscribe=${opts.unsubscribeUrl ? "yes" : "no"}`
    );
    return { ok: true, dryRun: true };
  }
  const creds = sesCredentials();
  if (!creds) {
    return { ok: false, error: EMAIL_NOT_CONFIGURED };
  }

  try {
    await sesClient(creds).send(new SendEmailCommand(buildSendEmailInput(opts)));
    return { ok: true };
  } catch (err) {
    if (err instanceof Error) {
      const name = err.name && err.name !== "Error" ? `${err.name}: ` : "";
      return { ok: false, error: `${name}${err.message || "Amazon SES send failed"}` };
    }
    return { ok: false, error: "Amazon SES send failed" };
  }
}
