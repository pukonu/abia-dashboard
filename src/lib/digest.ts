/**
 * Weekly digest: build the combined PDF, email body, and deliver to subscribers.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderToBuffer } from "@react-pdf/renderer";
import { complianceGroups, type ComplianceStatus } from "./compliance";
import { digestWeek } from "./digest-week";
import { appBaseUrl, EMAIL_NOT_CONFIGURED, isEmailConfigured, sendEmail } from "./email";
import { WeeklyDigestReport } from "./report-digest";
import { computeDashboard, delta, fmt, ratingFor, type Computed } from "./scoring";
import { isSectorDashboardThematic } from "./sector-dashboard";
import { loadDashboardData } from "./datasource";
import { isDatabaseConfigured, query } from "./db";
import { resolveDigestRecipients, type DigestAudience } from "./mailing-lists";

export type DigestSubscriber = {
  id: string;
  email: string;
  name: string | null;
  unsubscribe_token: string;
};

function deltaLabel(pair: { score: number | null; prevScore: number | null }): string {
  const d = delta(pair);
  if (d == null) return "—";
  if (Math.abs(d) < 0.05) return "steady";
  return `${d > 0 ? "+" : "−"}${fmt(Math.abs(d), 1)} pts`;
}

const ABIA_RED = "#8f1a22";
const EMAIL_LOGO_FILE = "abia-logo-email.png";
const EMAIL_LOGO_CID = "abia-logo";

/**
 * The small Abia seal shown in the email header. Embedded in the message so it
 * shows without the reader allowing remote images; null if it cannot be read.
 */
async function loadEmailLogo(): Promise<Buffer | null> {
  try {
    return await readFile(join(process.cwd(), "public", EMAIL_LOGO_FILE));
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

const COMPLIANCE_COLOUR: Record<ComplianceStatus, { fg: string; bg: string }> = {
  verified: { fg: "#166534", bg: "#dcfce7" },
  in_progress: { fg: "#92400e", bg: "#fef3c7" },
  not_complied: { fg: "#8f1a22", bg: "#fde8ea" },
};

/** The "Agency compliance" block of the email: three counts, then every agency under its stage. */
function complianceHtml(
  groups: Array<{ status: ComplianceStatus; label: string; agencies: string[] }>,
  total: number
): string {
  const counts = groups
    .map((g) => {
      const c = COMPLIANCE_COLOUR[g.status];
      return `<td width="33%" style="padding:10px 8px;background:${c.bg};border-radius:6px;text-align:center;">
                    <div style="font-size:22px;font-weight:700;color:${c.fg};line-height:1;">${g.agencies.length}</div>
                    <div style="margin-top:4px;font-family:Helvetica,Arial,sans-serif;font-size:11px;font-weight:600;color:${c.fg};text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(g.label)}</div>
                  </td>`;
    })
    .join('<td width="8" style="width:8px;"></td>');
  const lists = groups
    .filter((g) => g.agencies.length > 0)
    .map((g) => {
      const c = COMPLIANCE_COLOUR[g.status];
      return `<div style="margin-top:14px;font-family:Helvetica,Arial,sans-serif;font-size:12px;font-weight:700;color:${c.fg};text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(g.label)} (${g.agencies.length})</div>
              <ul style="margin:6px 0 0;padding-left:18px;font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#3f3f46;line-height:1.55;">
                ${g.agencies.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}
              </ul>`;
    })
    .join("");
  return `<div style="margin-top:28px;font-size:16px;font-weight:700;">Agency compliance</div>
              <p style="margin:8px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#71717a;line-height:1.45;">
                Where each of the ${total} agencies stands. Verified means the agency has complied and this has been checked.
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;">
                <tr>
                  ${counts}
                </tr>
              </table>
              ${lists}`;
}

export function buildDigestEmail(
  c: Computed,
  unsubscribeUrl: string,
  /** `cid:…` for an embedded logo, or an absolute URL. Defaults to the hosted file. */
  logoSrc: string = `${appBaseUrl()}/${EMAIL_LOGO_FILE}`
): { subject: string; html: string; text: string } {
  const label = digestWeek().label;
  const stateScore = c.stateScore.score == null ? "—" : fmt(c.stateScore.score, 1);
  const stateRating = ratingFor(c.stateScore.score).label;
  const stateDelta = deltaLabel(c.stateScore);

  const digestThematicIds = new Set(
    c.data.thematicAreas.filter(isSectorDashboardThematic).map((t) => t.id)
  );
  const digestSectors = c.data.sectors.filter((s) =>
    c.data.thematicAreas.some((t) => t.sector_id === s.id && isSectorDashboardThematic(t))
  );

  const sectorLines = digestSectors.map((s) => {
    const pair = c.sectorScores.get(s.id) ?? { score: null, prevScore: null };
    const score = pair.score == null ? "—" : fmt(pair.score, 1);
    const ta = c.data.thematicAreas.find((t) => t.sector_id === s.id && isSectorDashboardThematic(t));
    const taScore = ta ? c.thematicScores.get(ta.id)?.score : null;
    const dashScore = taScore == null ? score : fmt(taScore, 1);
    return `• ${s.name}: Sector Dashboard ${dashScore} (sector composite ${score}, ${ratingFor(pair.score).label}, ${deltaLabel(pair)})`;
  });

  const attention = [...c.indicators]
    .filter((i) => i.reportsAtState)
    .filter((i) => digestThematicIds.has(i.thematicArea.id))
    .filter((i) => i.score != null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .slice(0, 5);

  // Agency compliance for the Governor: active agencies only (c.data leaves out disabled ones).
  const compliance = complianceGroups(c.data.mdas, c.data.sectors);
  const complianceTotal = compliance.reduce((n, g) => n + g.agencies.length, 0);
  const agencyLabel = (a: (typeof compliance)[number]["agencies"][number]) =>
    `${a.mda.name}${a.mda.abbreviation ? ` (${a.mda.abbreviation})` : ""}${a.sector ? ` · ${a.sector.name}` : ""}`;

  const subject = `Abia Scorecard Digest — ${label}`;

  const text = [
    `Abia Scorecard Digest — ${label}`,
    "",
    `State Performance Index: ${stateScore} (${stateRating}, ${stateDelta} vs previous period)`,
    "",
    `Agency compliance (${complianceTotal} agencies): ${compliance.map((g) => `${g.label} ${g.agencies.length}`).join(" · ")}`,
    ...compliance.flatMap((g) =>
      g.agencies.length === 0 ? [] : [`${g.label}:`, ...g.agencies.map((a) => `• ${agencyLabel(a)}`)]
    ),
    "",
    "Sector Dashboards in this digest:",
    ...(sectorLines.length > 0 ? sectorLines : ["• No sectors have a Sector Dashboard thematic area marked yet."]),
    "",
    "Sector Dashboard indicators requiring attention:",
    ...(attention.length > 0
      ? attention.map(
          (i) => `• ${i.indicator.name} (${i.sector.name}): score ${i.score == null ? "—" : fmt(i.score, 0)}`
        )
      : ["• None"]),
    "",
    "The attached PDF covers only Sector Dashboard thematic areas (one per sector).",
    "",
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");

  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:Georgia,Times,serif;color:#18181b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="background:${ABIA_RED};padding:20px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td width="64" valign="middle" style="width:64px;padding-right:16px;">
                    <img src="${logoSrc}" width="64" height="66" alt="Seal of the Government of Abia State" style="display:block;width:64px;height:66px;border:0;background:#ffffff;border-radius:50%;" />
                  </td>
                  <td valign="middle">
                    <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:rgba(255,255,255,0.8);font-family:Helvetica,Arial,sans-serif;">
                      Government of Abia State
                    </div>
                    <div style="margin-top:6px;font-size:22px;font-weight:700;color:#ffffff;">
                      Abia Scorecard Digest
                    </div>
                    <div style="margin-top:4px;font-size:13px;color:rgba(255,255,255,0.9);font-family:Helvetica,Arial,sans-serif;">
                      Week of ${label}
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px;">
              <div style="font-family:Helvetica,Arial,sans-serif;font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#71717a;">
                Abia State Performance Index
              </div>
              <div style="margin-top:4px;font-size:36px;font-weight:700;line-height:1;">
                ${stateScore}
              </div>
              <div style="margin-top:6px;font-family:Helvetica,Arial,sans-serif;font-size:14px;color:#3f3f46;">
                ${stateRating} overall · ${stateDelta} vs previous period
              </div>

              ${complianceHtml(compliance.map((g) => ({ status: g.status, label: g.label, agencies: g.agencies.map(agencyLabel) })), complianceTotal)}

              <div style="margin-top:28px;font-size:16px;font-weight:700;">Sector Dashboards</div>
              <p style="margin:8px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#71717a;line-height:1.45;">
                Only thematic areas marked as Sector Dashboard are included (${digestSectors.length} sector${digestSectors.length === 1 ? "" : "s"}).
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;font-family:Helvetica,Arial,sans-serif;font-size:13px;">
                ${
                  digestSectors.length === 0
                    ? `<tr><td style="padding:8px 0;color:#71717a;">No Sector Dashboard thematic areas configured yet.</td></tr>`
                    : digestSectors
                        .map((s) => {
                          const pair = c.sectorScores.get(s.id) ?? { score: null, prevScore: null };
                          const ta = c.data.thematicAreas.find(
                            (t) => t.sector_id === s.id && isSectorDashboardThematic(t)
                          );
                          const taScore = ta ? c.thematicScores.get(ta.id)?.score : null;
                          const score = taScore == null ? (pair.score == null ? "—" : fmt(pair.score, 1)) : fmt(taScore, 1);
                          return `<tr>
                      <td style="padding:8px 0;border-bottom:1px solid #f4f4f5;color:#18181b;">${s.name}</td>
                      <td style="padding:8px 0;border-bottom:1px solid #f4f4f5;text-align:right;color:#3f3f46;">${score} · ${ratingFor(taScore ?? pair.score).label}</td>
                    </tr>`;
                        })
                        .join("")
                }
              </table>

              <div style="margin-top:28px;font-size:16px;font-weight:700;">Needs attention</div>
              <ul style="margin:10px 0 0;padding-left:18px;font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#3f3f46;line-height:1.55;">
                ${
                  attention.length === 0
                    ? "<li>No Sector Dashboard indicators currently flagged.</li>"
                    : attention
                        .map(
                          (i) =>
                            `<li><strong style="color:#18181b;">${i.indicator.name}</strong> — ${i.sector.name} (score ${i.score == null ? "—" : fmt(i.score, 0)})</li>`
                        )
                        .join("")
                }
              </ul>

              <p style="margin:24px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#52525b;line-height:1.55;">
                The attached PDF includes the statewide summary plus each sector’s Sector Dashboard thematic area only.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px 24px;border-top:1px solid #f4f4f5;font-family:Helvetica,Arial,sans-serif;font-size:11px;color:#a1a1aa;line-height:1.5;">
              You are receiving this because you subscribed to the Abia State weekly digest.
              <a href="${unsubscribeUrl}" style="color:#71717a;">Unsubscribe</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  return { subject, html, text };
}

export async function renderWeeklyDigestPdf(c: Computed): Promise<Buffer> {
  const buffer = await renderToBuffer(WeeklyDigestReport({ c }));
  return Buffer.from(buffer);
}

export type DigestSendResult = {
  total: number;
  sent: number;
  failed: Array<{ email: string; error: string }>;
  skippedReason?: string;
  /** true when EMAIL_DRY_RUN is on: the messages were built but none was sent */
  dryRun?: boolean;
};

/**
 * Generate one PDF for the current dashboard snapshot and email it, one
 * message per address. Safe to call from the Monday cron route or manually.
 *
 * Recipients (see mailing-lists.ts): active subscribers plus the members of
 * every mailing list that receives the digest, minus anyone who has
 * unsubscribed. A failure for one address is reported and does not stop the
 * rest.
 */
export async function sendWeeklyDigest(options?: {
  /** Limit to specific emails among the recipients (for testing). */
  onlyEmails?: string[];
  /** Send to one mailing list's members only (a test send), instead of the weekly audience. */
  listId?: string;
}): Promise<DigestSendResult> {
  if (!isEmailConfigured()) {
    return { total: 0, sent: 0, failed: [], skippedReason: `Email is not configured. ${EMAIL_NOT_CONFIGURED}` };
  }

  if (!isDatabaseConfigured()) {
    return { total: 0, sent: 0, failed: [], skippedReason: "The database is not configured." };
  }

  const audience: DigestAudience = options?.listId ? { listId: options.listId } : "weekly";
  let subscribers: DigestSubscriber[];
  try {
    subscribers = await resolveDigestRecipients(audience, options?.onlyEmails);
  } catch (err) {
    throw new Error(`Failed to load the digest's recipients: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (subscribers.length === 0) {
    return {
      total: 0,
      sent: 0,
      failed: [],
      skippedReason: options?.listId
        ? "Nobody on this list can be sent the digest (it is empty, or everyone on it has unsubscribed)."
        : "No active subscribers.",
    };
  }

  const data = await loadDashboardData();
  if (!data.available) {
    return {
      total: subscribers.length,
      sent: 0,
      failed: [],
      skippedReason: "Could not load live dashboard data for the digest.",
    };
  }

  const c = computeDashboard(data);
  const pdf = await renderWeeklyDigestPdf(c);
  const filename = `abia-scorecard-digest-${new Date().toISOString().slice(0, 10)}.pdf`;
  const base = appBaseUrl();
  const logo = await loadEmailLogo();

  const failed: Array<{ email: string; error: string }> = [];
  let sent = 0;
  let dryRun = false;

  for (const sub of subscribers) {
    const unsubscribeUrl = `${base}/api/digest/unsubscribe?token=${sub.unsubscribe_token}`;
    const { subject, html, text } = buildDigestEmail(
      c,
      unsubscribeUrl,
      logo ? `cid:${EMAIL_LOGO_CID}` : undefined
    );
    const result = await sendEmail({
      to: sub.email,
      subject,
      html,
      text,
      attachments: [
        { filename, content: pdf, contentType: "application/pdf" },
        ...(logo
          ? [{ filename: EMAIL_LOGO_FILE, content: logo, contentType: "image/png", contentId: EMAIL_LOGO_CID }]
          : []),
      ],
      unsubscribeUrl,
    });

    if (!result.ok) {
      failed.push({ email: sub.email, error: result.error });
      continue;
    }

    sent += 1;
    if (result.dryRun) {
      dryRun = true;
      continue;
    }
    // Best effort: the email has gone; a failed timestamp must not report it as failed.
    await query("update digest_subscriptions set last_sent_at = now() where id = $1", [sub.id]).catch((err) =>
      console.error("Could not record the digest send time:", err instanceof Error ? err.message : err)
    );
  }

  return { total: subscribers.length, sent, failed, ...(dryRun ? { dryRun } : {}) };
}
