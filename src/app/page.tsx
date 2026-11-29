import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { TrendChart } from "@/components/charts";
import { formatIndicatorMetric } from "@/components/indicator-result-line";
import PublicSite, { INK_BAND, RED_BAND, Section, SectionHeading, Stamp, Ticket } from "@/components/public/PublicSite";
import { DeltaTag, ScoreBadge } from "@/components/score";
import { loadDashboardData } from "@/lib/datasource";
import { latestDataDate } from "@/lib/public-data";
import { computeDashboard, delta, fmt, fmtValue, ratingFor, type IndicatorComputed } from "@/lib/scoring";

/**
 * Public home page: what the Government of Abia State measures, the latest
 * published figure for each, and where administrators sign in.
 *
 * The working dashboard that used to live here is at /overview.
 */

export const metadata = {
  title: { absolute: "Abia State Dashboard — the state's performance, in the open" },
  description:
    "The latest published figures for every indicator the Government of Abia State tracks against its targets, by sector and Local Government Area.",
};

const container = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";

function monthYear(isoDate: string | null): string {
  if (!isoDate) return "—";
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-NG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Up to `perSector` headline indicators from each sector: featured first, then most recent. */
function headlineFigures(indicators: IndicatorComputed[], perSector: number, limit: number): IndicatorComputed[] {
  const bySector = new Map<string, IndicatorComputed[]>();
  for (const ic of indicators) {
    if (!ic.reportsAtState || !ic.latest) continue;
    const list = bySector.get(ic.sector.id) ?? [];
    list.push(ic);
    bySector.set(ic.sector.id, list);
  }
  const picked: IndicatorComputed[] = [];
  for (const list of bySector.values()) {
    list.sort(
      (a, b) =>
        (a.indicator.featured_rank ?? 999) - (b.indicator.featured_rank ?? 999) ||
        (b.latest?.period.end_date ?? "").localeCompare(a.latest?.period.end_date ?? "") ||
        a.indicator.name.localeCompare(b.indicator.name, undefined, { numeric: true })
    );
    picked.push(...list.slice(0, perSector));
  }
  return picked.slice(0, limit);
}

export default async function HomePage() {
  const data = await loadDashboardData();
  const c = computeDashboard(data);

  const reported = c.indicators.filter((ic) => ic.latest);
  const asOf = latestDataDate(c);
  const state = c.stateScore;
  const stateBand = ratingFor(state.score);
  const sectors = data.sectors.map((sector) => ({
    sector,
    pair: c.sectorScores.get(sector.id) ?? { score: null, prevScore: null },
    count: c.indicators.filter((ic) => ic.sector.id === sector.id).length,
  }));
  const figures = headlineFigures(c.indicators, 2, 12);
  const trendPoints = c.trend.map((t) => ({ label: t.label, State: t.state }));

  // The hero's background is the ledger itself: real indicator names and their latest values.
  const ledger = reported
    .filter((ic) => ic.reportsAtState)
    .slice(0, 60)
    .map((ic) => `${ic.indicator.name}  ${fmtValue(ic.latest!.abia, ic.indicator.unit)}`);

  return (
    <PublicSite active="home" unavailable={!data.available}>
      {/* Opening: the promise, on the ledger */}
      <div className={`${INK_BAND} relative overflow-hidden`}>
        {ledger.length > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 hidden select-none overflow-hidden font-mono md:block text-[11px] leading-[1.9] text-zinc-100/15"
            style={{
              maskImage: "linear-gradient(100deg, transparent 0%, transparent 42%, #000 78%)",
              WebkitMaskImage: "linear-gradient(100deg, transparent 0%, transparent 42%, #000 78%)",
            }}
          >
            <div className="flex flex-wrap gap-x-8 px-4 py-6 uppercase tracking-[0.06em]">
              {[...ledger, ...ledger, ...ledger].map((line, i) => (
                <span key={i} className="whitespace-nowrap">
                  {line}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className={`${container} relative pb-16 pt-12 sm:pb-24 sm:pt-20`}>
          <Stamp inverse>Open performance data</Stamp>
          <h1 className="display mt-7 max-w-3xl text-balance text-5xl font-medium leading-[1.02] tracking-[-0.02em] sm:text-6xl lg:text-7xl">
            Abia State&rsquo;s performance, in the open.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-zinc-300">
            Every indicator the Government of Abia State tracks against its targets: the latest figure, the target
            it is measured against, and how close the state is. Free to read and download.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Ticket href="/overview" tone="on-dark">
              Explore the dashboard
            </Ticket>
            <Ticket href="/api/v1/indicators?format=csv" tone="outline-on-dark" external>
              Download the data
            </Ticket>
          </div>
          {/* Counts are only shown when they were actually read from the database. */}
          {data.available && (
            <dl className="mt-14 flex flex-wrap gap-x-10 gap-y-4 border-t border-white/15 pt-6 font-mono text-[12px] uppercase tracking-[0.08em] text-zinc-300">
              <div>
                <dt className="text-zinc-400">Latest data</dt>
                <dd className="mt-1 text-sm text-white">{monthYear(asOf)}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">Indicators published</dt>
                <dd className="mt-1 text-sm text-white">{c.indicators.length}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">Reported so far</dt>
                <dd className="mt-1 text-sm text-white">
                  {reported.length} of {c.indicators.length}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-400">Coverage</dt>
                <dd className="mt-1 text-sm text-white">
                  {data.sectors.length} sectors · {data.lgas.length} LGAs
                </dd>
              </div>
            </dl>
          )}
        </div>
      </div>

      {/* One figure, with its unit and how it is made */}
      <Section muted>
        <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center">
          <div>
            <Stamp>Abia State Performance Index</Stamp>
            <div className="mt-6 flex items-baseline gap-3">
              <span className="display text-7xl font-normal leading-none tabular-nums text-zinc-950 dark:text-zinc-50 sm:text-8xl">
                {state.score == null ? "—" : fmt(state.score, 0)}
              </span>
              <span className="text-lg text-zinc-500">out of 100</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-base font-medium text-zinc-900 dark:text-zinc-100">
              <span className="inline-flex items-center gap-2">
                <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: stateBand.color }} />
                {stateBand.label}
              </span>
              <DeltaTag value={delta(state)} suffix="pts vs previous period" />
            </div>
            <p className="mt-5 max-w-md text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
              A weighted composite of {reported.length} reported indicators across {data.sectors.length} sectors.
              Each indicator is scored from 0 to 100 by how close its latest figure is to its official target.
              Indicators with no report yet are left out, not counted as zero.{" "}
              <Link href="/support#scores" className="font-medium text-civic underline dark:text-civic-soft">
                How scores work
              </Link>
            </p>
          </div>
          <div className="min-w-0">
            <div className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
              State composite over time
            </div>
            <TrendChart
              points={trendPoints}
              series={[{ key: "State", name: "State composite", color: "#8f1a22" }]}
              height={240}
            />
          </div>
        </div>
      </Section>

      {/* Sectors as a ruled list */}
      <Section>
        <SectionHeading
          title="Sector by sector"
          lede="Each sector's score combines its indicators, weighted by importance. Open a sector for its indicators, facilities and trend."
        />
        <div className="mt-10 grid gap-x-12 md:grid-cols-2">
          {sectors.map(({ sector, pair, count }) => {
            const band = ratingFor(pair.score);
            return (
              <Link
                key={sector.id}
                href={`/sectors/${sector.slug}`}
                className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 border-t border-zinc-200 py-5 dark:border-zinc-800"
              >
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="display text-xl font-medium text-zinc-950 group-hover:underline dark:text-zinc-50">
                      {sector.name}
                    </span>
                    <span className="shrink-0 text-xs text-zinc-500">{count} indicators</span>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(0, Math.min(100, pair.score ?? 0))}%`, background: band.color }}
                    />
                  </div>
                  <div className="mt-2 text-xs text-zinc-500">{band.label}</div>
                </div>
                <div className="display w-14 text-right text-3xl font-normal tabular-nums text-zinc-950 dark:text-zinc-50">
                  {pair.score == null ? "—" : fmt(pair.score, 0)}
                </div>
              </Link>
            );
          })}
        </div>
      </Section>

      {/* Indicators and their values */}
      <Section muted>
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionHeading
            title="Latest published figures"
            lede="Headline indicators from each sector, with the figure most recently reported and the target it is measured against."
          />
          <div className="flex flex-wrap gap-3">
            <Ticket href="/indicators" tone="outline">
              All {c.indicators.length} indicators
            </Ticket>
          </div>
        </div>

        {figures.length === 0 ? (
          <p className="mt-10 border-t border-zinc-200 pt-6 text-sm text-zinc-500 dark:border-zinc-800">
            No figures have been reported yet.
          </p>
        ) : (
          <div className="mt-10 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-y border-zinc-300 font-mono text-[11px] uppercase tracking-[0.1em] text-zinc-500 dark:border-zinc-700">
                  <th scope="col" className="py-3 pr-4 font-semibold">
                    Indicator
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-semibold">
                    Latest figure
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-semibold">
                    Target
                  </th>
                  <th scope="col" className="py-3 pr-4 font-semibold">
                    Period
                  </th>
                  <th scope="col" className="py-3 font-semibold">
                    Against target
                  </th>
                </tr>
              </thead>
              <tbody>
                {figures.map((ic) => (
                  <tr key={ic.indicator.id} className="border-b border-zinc-200 dark:border-zinc-800">
                    <th scope="row" className="py-4 pr-4 font-normal">
                      <Link
                        href={`/indicators/${ic.indicator.id}`}
                        className="font-medium text-zinc-950 hover:underline dark:text-zinc-50"
                      >
                        {ic.indicator.name}
                      </Link>
                      <div className="mt-0.5 text-xs text-zinc-500">
                        {ic.sector.name} · {ic.domain.name}
                      </div>
                    </th>
                    <td className="display py-4 pr-4 text-right text-lg tabular-nums text-zinc-950 dark:text-zinc-50">
                      {fmtValue(ic.latest!.abia, ic.indicator.unit)}
                    </td>
                    <td className="py-4 pr-4 text-right tabular-nums text-zinc-600 dark:text-zinc-400">
                      {formatIndicatorMetric(ic.latest!.target ?? ic.indicator.target_value, ic.indicator.unit)}
                    </td>
                    <td className="py-4 pr-4 text-zinc-600 dark:text-zinc-400">{ic.latest!.period.label}</td>
                    <td className="py-4">
                      <ScoreBadge score={ic.score} showLabel />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-xs text-zinc-500">
          “Against target” is the 0–100 score for that indicator. Figures marked as rolled up are combined from
          LGA or facility reports.
        </p>
      </Section>

      {/* Ways in, and how to read the figures — ruled, not carded */}
      <Section>
        <SectionHeading title="Find what you are looking for" />
        <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              href: "/lgas",
              title: "Your Local Government Area",
              body: `Pick one of the ${data.lgas.length} LGAs on the map to see how it compares and which facilities report there.`,
              action: "Open the LGA map",
            },
            {
              href: "/mdas",
              title: "A ministry or agency",
              body: "See the indicators each ministry, department and agency is responsible for reporting.",
              action: "Browse MDAs",
            },
            {
              href: "/support#scores",
              title: "What the scores mean",
              body: "How a figure becomes a score, what the four rating bands are, and why grey means not yet reported.",
              action: "Read the method",
            },
            {
              href: "/developer",
              title: "The data itself",
              body: "Download every published figure as a spreadsheet, or read it from the API in your own tools.",
              action: "Developer guide",
            },
          ].map((item) => (
            <div key={item.href} className="flex flex-col border-t border-zinc-300 pt-6 dark:border-zinc-700">
              <h3 className="display text-2xl font-medium leading-tight text-zinc-950 dark:text-zinc-50">
                {item.title}
              </h3>
              <p className="mt-3 flex-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">{item.body}</p>
              <Link
                href={item.href}
                className="mt-5 inline-flex items-center gap-1.5 font-mono text-[12.5px] font-semibold uppercase tracking-[0.04em] text-civic hover:underline dark:text-civic-soft"
              >
                {item.action}
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
              </Link>
            </div>
          ))}
        </div>
      </Section>

      {/* Closing band: the one action for administrators */}
      <div id="administrators" className={`${RED_BAND} scroll-mt-24`}>
        <div className={`${container} grid gap-10 py-16 sm:py-20 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-center`}>
          <div>
            <Stamp inverse>For administrators</Stamp>
            <h2 className="display mt-6 max-w-xl text-balance text-4xl font-medium leading-[1.08] sm:text-5xl">
              Reporting for a ministry, agency or LGA?
            </h2>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-zinc-300">
              Sign in to enter this period&rsquo;s results, attach evidence and see what is still outstanding for
              your office. Accounts are issued by the dashboard team.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row lg:flex-col lg:items-stretch">
            <Ticket href="/login" tone="on-dark">
              Sign in to Manage
            </Ticket>
            <Ticket href="/support#officers" tone="outline-on-dark">
              Help for reporting officers
            </Ticket>
            <Ticket href="/developer#publish" tone="outline-on-dark">
              Send results from your system
            </Ticket>
          </div>
        </div>
      </div>
    </PublicSite>
  );
}
