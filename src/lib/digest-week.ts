/**
 * The week a digest covers. The digest goes out on Monday at 06:00
 * Africa/Lagos and reports on the week before, so the week is always the last
 * complete Monday-to-Sunday, whatever day a digest is actually sent.
 */

/** Africa/Lagos is UTC+1 all year (no daylight saving). */
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function longDate(d: Date, withMonth = true, withYear = true): string {
  return [d.getUTCDate(), withMonth ? MONTHS[d.getUTCMonth()] : null, withYear ? d.getUTCFullYear() : null]
    .filter((part) => part != null)
    .join(" ");
}

export type DigestWeek = {
  /** Monday the week starts, and Sunday it ends, as UTC-midnight dates of the Lagos calendar day */
  start: Date;
  end: Date;
  /** e.g. "23–29 November 2026", "30 November – 6 December 2026" */
  label: string;
  /** the Lagos calendar date the digest is produced, e.g. "30 November 2026" */
  issued: string;
};

export function digestWeek(now: Date = new Date()): DigestWeek {
  const lagos = new Date(now.getTime() + LAGOS_OFFSET_MS);
  const today = Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate());
  const daysSinceMonday = (lagos.getUTCDay() + 6) % 7;
  const thisMonday = today - daysSinceMonday * DAY_MS;
  const start = new Date(thisMonday - 7 * DAY_MS);
  const end = new Date(thisMonday - DAY_MS);

  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const sameMonth = sameYear && start.getUTCMonth() === end.getUTCMonth();
  const label = sameMonth
    ? `${start.getUTCDate()}–${longDate(end)}`
    : `${longDate(start, true, !sameYear)} – ${longDate(end)}`;

  return { start, end, label, issued: longDate(new Date(today)) };
}
