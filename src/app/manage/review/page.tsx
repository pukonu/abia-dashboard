import Link from "next/link";
import { Flash } from "@/components/forms";
import { VerifiedMark } from "@/components/provenance";
import { PageHeader, SectionTitle } from "@/components/ui";
import { loadDashboardData } from "@/lib/datasource";
import { isMissingRelationError, query } from "@/lib/db";
import { describeSource } from "@/lib/indicator-collection";
import { requireSuperAdmin } from "@/lib/manage-access";
import { computeDashboard, fmt, fmtValue, type IndicatorComputed } from "@/lib/scoring";
import { approveFigures, withdrawApproval } from "./actions";

export const metadata = { title: "Review and approve figures" };

const smallButton =
  "rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50";
const primaryButton =
  "rounded-md bg-zinc-950 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50";

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
}

function keyOf(i: IndicatorComputed): string {
  return `${i.indicator.id}|${i.latest!.period.id}`;
}

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; sector?: string }>;
}) {
  const { msg, err, sector: sectorSlug = "" } = await searchParams;
  await requireSuperAdmin("/manage/review");

  // The approvals table arrives with migration 26; say so plainly until it is applied.
  let tableMissing = false;
  try {
    await query("select 1 from result_verifications limit 1");
  } catch (error) {
    if (isMissingRelationError(error)) tableMissing = true;
    else throw error;
  }

  const data = await loadDashboardData();
  const c = computeDashboard(data);
  const reported = c.indicators.filter((i) => i.reportsAtState && i.latest);
  const sectors = data.sectors.filter((s) => reported.some((i) => i.sector.id === s.id));
  const current = sectors.find((s) => s.slug === sectorSlug) ?? null;
  const shown = current ? reported.filter((i) => i.sector.id === current.id) : reported;
  const pending = shown.filter((i) => !i.latest!.verified);
  const verified = shown.filter((i) => i.latest!.verified);
  const totalPending = reported.filter((i) => !i.latest!.verified).length;

  return (
    <>
      <PageHeader
        eyebrow="Quality"
        title="Review and approve figures"
        subtitle="After the review session, approve the figures you are satisfied with. Approved figures carry a verified tick on the dashboard and in the Abia Scorecard Digest."
      />

      <Flash msg={msg} err={err} />

      {tableMissing && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Approvals cannot be saved yet: the database is missing the approvals table. Apply the database migrations
          (<code className="rounded bg-amber-100 px-1">yarn db:deploy</code>), then reload.
        </div>
      )}

      {!data.available ? (
        <div className="card card-pad text-sm text-red-800">The dashboard&rsquo;s data could not be read.</div>
      ) : (
        <>
          <div className="mb-4 rounded-md border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-sm text-zinc-700">
            <strong className="font-semibold text-zinc-900">{totalPending.toLocaleString("en")}</strong> of{" "}
            {reported.length.toLocaleString("en")} reported statewide figures are waiting for approval. An approval
            covers the figure as it stands: if the value is changed later, the tick comes off and the figure returns
            to this list.
          </div>

          <nav aria-label="Sector" className="mb-5 flex flex-wrap gap-2">
            <Link href="/manage/review" className={smallButton} aria-current={current ? undefined : "page"}>
              All sectors
            </Link>
            {sectors.map((s) => {
              const waiting = reported.filter((i) => i.sector.id === s.id && !i.latest!.verified).length;
              return (
                <Link
                  key={s.id}
                  href={`/manage/review?sector=${s.slug}`}
                  className={smallButton}
                  aria-current={current?.id === s.id ? "page" : undefined}
                >
                  {s.name} ({waiting})
                </Link>
              );
            })}
          </nav>

          <SectionTitle hint={`${pending.length} ${pending.length === 1 ? "figure" : "figures"}`}>
            Waiting for approval{current ? `: ${current.name}` : ""}
          </SectionTitle>
          {pending.length === 0 ? (
            <div className="card card-pad mb-6 text-sm text-zinc-500">Nothing is waiting for approval here.</div>
          ) : (
            <form action={approveFigures} className="card mb-6 overflow-hidden">
              <input type="hidden" name="sector" value={current?.slug ?? ""} />
              <ul className="divide-y divide-zinc-100">
                {pending.map((i) => (
                  <li key={i.indicator.id}>
                    <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-zinc-50">
                      <input
                        type="checkbox"
                        name="key"
                        value={keyOf(i)}
                        defaultChecked
                        className="mt-1 h-4 w-4 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-zinc-900">{i.indicator.name}</span>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          {i.sector.name} · {i.latest!.period.label} · {describeSource(i.latest!)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-sm font-semibold text-zinc-900">
                          {fmtValue(i.latest!.abia, i.indicator.unit)}
                        </span>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          target {fmtValue(i.latest!.target, i.indicator.unit)} · score{" "}
                          {i.score == null ? "—" : fmt(i.score, 0)}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-2 border-t border-zinc-200 bg-zinc-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-zinc-500">
                  Every figure starts ticked. Untick any you are not ready to approve, then approve the rest.
                </p>
                <button type="submit" disabled={tableMissing} className={primaryButton}>
                  Approve ticked figures
                </button>
              </div>
            </form>
          )}

          <SectionTitle hint={`${verified.length} ${verified.length === 1 ? "figure" : "figures"}`}>
            Approved{current ? `: ${current.name}` : ""}
          </SectionTitle>
          {verified.length === 0 ? (
            <div className="card card-pad text-sm text-zinc-500">No figures have been approved here yet.</div>
          ) : (
            <ul className="card divide-y divide-zinc-100 overflow-hidden">
              {verified.map((i) => (
                <li key={i.indicator.id} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 shrink-0">
                    <VerifiedMark point={i.latest} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link href={`/indicators/${i.indicator.id}`} className="block text-sm font-medium text-zinc-900 hover:underline">
                      {i.indicator.name}
                    </Link>
                    <span className="mt-0.5 block text-xs text-zinc-500">
                      {i.sector.name} · {i.latest!.period.label} · {fmtValue(i.latest!.abia, i.indicator.unit)} ·
                      approved{i.latest!.verified?.by ? ` by ${i.latest!.verified.by}` : ""}
                      {i.latest!.verified?.at ? ` on ${when(i.latest!.verified.at)}` : ""}
                    </span>
                  </span>
                  <form action={withdrawApproval} className="shrink-0">
                    <input type="hidden" name="sector" value={current?.slug ?? ""} />
                    <input type="hidden" name="key" value={keyOf(i)} />
                    <button type="submit" className={smallButton} aria-label={`Withdraw approval of ${i.indicator.name}`}>
                      Withdraw
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
