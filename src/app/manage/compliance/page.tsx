import Link from "next/link";
import { Flash } from "@/components/forms";
import { PageHeader, SectionTitle } from "@/components/ui";
import { COMPLIANCE_LABEL, COMPLIANCE_STATUSES, complianceOf, type ComplianceStatus } from "@/lib/compliance";
import { loadDashboardData } from "@/lib/datasource";
import { query } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/manage-access";
import { computeDashboard } from "@/lib/scoring";
import { setAgencyCompliance } from "./actions";

export const metadata = { title: "Agency compliance" };

const BADGE: Record<ComplianceStatus, string> = {
  verified: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300",
  in_progress: "bg-amber-50 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300",
  not_complied: "bg-zinc-100 text-zinc-700 ring-1 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300",
};

const selectClass =
  "rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200/80";
const saveButton =
  "rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50";

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
}

export default async function AgencyCompliancePage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string }>;
}) {
  const { msg, err } = await searchParams;
  await requireSuperAdmin("/manage/compliance");

  // The columns arrive with migration 28; say so plainly until it is applied.
  let columnsMissing = false;
  try {
    await query("select compliance_status from mdas limit 1");
  } catch {
    columnsMissing = true;
  }

  // Active agencies only: a disabled agency is left out of the digest too.
  const data = await loadDashboardData();
  const c = computeDashboard(data);
  const reported = new Map<string, { total: number; withData: number }>();
  for (const i of c.indicators) {
    const id = i.indicator.responsible_mda_id;
    if (!id) continue;
    const row = reported.get(id) ?? { total: 0, withData: 0 };
    row.total += 1;
    if (i.latest) row.withData += 1;
    reported.set(id, row);
  }

  const counts = Object.fromEntries(
    COMPLIANCE_STATUSES.map((s) => [s, data.mdas.filter((m) => complianceOf(m) === s).length])
  ) as Record<ComplianceStatus, number>;
  const sectors = data.sectors.filter((s) => data.mdas.some((m) => m.sector_id === s.id));

  return (
    <>
      <PageHeader
        eyebrow="Accountability"
        title="Agency compliance"
        subtitle="Set each agency's stage: Not complied, In progress, or Verified once it has complied. The weekly digest email shows the Governor where every agency stands."
      />

      <Flash msg={msg} err={err} />

      {columnsMissing && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Compliance cannot be saved yet: the database is missing its compliance columns. Apply the database
          migrations (<code className="rounded bg-amber-100 px-1">yarn db:deploy</code>), then reload.
        </div>
      )}

      {!data.available ? (
        <div className="card card-pad text-sm text-red-800">The dashboard&rsquo;s data could not be read.</div>
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-3">
            {(["verified", "in_progress", "not_complied"] as const).map((s) => (
              <div key={s} className="card card-pad">
                <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">{COMPLIANCE_LABEL[s]}</div>
                <div className="mt-1 display text-2xl font-semibold text-zinc-900">{counts[s]}</div>
              </div>
            ))}
          </div>

          <p className="mb-5 max-w-3xl text-sm text-zinc-500">
            The figure beside each agency is how many of the indicators it is responsible for have a reported value,
            to help you judge progress. The stage itself only changes when you change it. Disabled agencies are not
            listed here or in the digest. <Link href="/manage/mdas" className="underline">Manage agencies</Link>
          </p>

          {sectors.map((sector) => (
            <section key={sector.id} className="mb-6">
              <SectionTitle>{sector.name}</SectionTitle>
              <ul className="card divide-y divide-zinc-100 overflow-hidden">
                {data.mdas
                  .filter((m) => m.sector_id === sector.id)
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((m) => {
                    const status = complianceOf(m);
                    const r = reported.get(m.id) ?? { total: 0, withData: 0 };
                    return (
                      <li key={m.id} id={`mda-${m.id}`} className="scroll-mt-24 px-4 py-3">
                        <form
                          action={setAgencyCompliance}
                          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <input type="hidden" name="id" value={m.id} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-zinc-900">{m.name}</span>
                              {m.abbreviation ? <span className="text-xs text-zinc-500">{m.abbreviation}</span> : null}
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${BADGE[status]}`}>
                                {COMPLIANCE_LABEL[status]}
                              </span>
                            </div>
                            <div className="mt-0.5 text-xs text-zinc-500">
                              {r.total === 0
                                ? "No indicators assigned"
                                : `${r.withData} of ${r.total} indicators reported`}
                              {m.compliance_updated_at
                                ? ` · set${m.compliance_updated_by ? ` by ${m.compliance_updated_by}` : ""} on ${when(m.compliance_updated_at)}`
                                : ""}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <label className="sr-only" htmlFor={`status-${m.id}`}>
                              Compliance stage for {m.name}
                            </label>
                            <select
                              id={`status-${m.id}`}
                              name="status"
                              defaultValue={status}
                              disabled={columnsMissing}
                              className={selectClass}
                            >
                              {COMPLIANCE_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {COMPLIANCE_LABEL[s]}
                                </option>
                              ))}
                            </select>
                            <button type="submit" disabled={columnsMissing} className={saveButton}>
                              Save
                            </button>
                          </div>
                        </form>
                      </li>
                    );
                  })}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}
