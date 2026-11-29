import Link from "next/link";
import { formatIndicatorMetric } from "@/components/indicator-result-line";
import { VerifiedMark } from "@/components/provenance";
import { DeltaTag, ScoreBadge } from "@/components/score";
import { SectionTitle } from "@/components/ui";
import { type Breakdown, facilityBreakdown } from "@/lib/facility-breakdowns";
import { coverageLabel } from "@/lib/indicator-collection";
import type { Computed, IndicatorComputed } from "@/lib/scoring";
import type { DashboardData, Lga, Sector } from "@/lib/types";

interface Tile {
  ic: IndicatorComputed;
  value: number | null;
  periodLabel: string | null;
  change: number | null;
  previousLabel: string | null;
  score: number | null;
  note: string | null;
  breakdown: Breakdown | null;
}

/** Featured indicators of a sector, in rank order. */
export function featuredIndicators(c: Computed, sector: Sector): IndicatorComputed[] {
  return c.indicators
    .filter((ic) => ic.sector.id === sector.id && ic.indicator.featured_rank != null)
    .sort(
      (a, b) =>
        (a.indicator.featured_rank ?? 0) - (b.indicator.featured_rank ?? 0) ||
        a.indicator.name.localeCompare(b.indicator.name, undefined, { numeric: true })
    );
}

function statewideTile(data: DashboardData, ic: IndicatorComputed): Tile {
  const latest = ic.latest;
  const rollup = latest?.rollup ?? null;
  let note: string | null = null;
  if (latest?.source === "override") note = "Statewide figure entered by hand";
  else if (latest?.source === "rollup" && rollup) {
    note = coverageLabel(ic.collectedAt === "lga" ? "lga" : "facility", rollup.coverage);
  }
  return {
    ic,
    value: latest?.abia ?? null,
    periodLabel: latest?.period.label ?? null,
    change: latest && ic.previous ? latest.abia - ic.previous.abia : null,
    previousLabel: ic.previous?.period.label ?? null,
    score: ic.score,
    note,
    // An override is not built from facility returns, so a split of them would not add up to it.
    breakdown: latest?.source === "override" ? null : facilityBreakdown(data, ic),
  };
}

function lgaTile(data: DashboardData, c: Computed, ic: IndicatorComputed, lga: Lga): Tile {
  const v = c.lgaIndicators.find((x) => x.ic.indicator.id === ic.indicator.id && x.lga.id === lga.id);
  if (!v) {
    // A statewide-only indicator has no LGA value: show the statewide one, labelled.
    if (ic.collectedAt === "state") return { ...statewideTile(data, ic), note: "Statewide figure" };
    return {
      ic,
      value: null,
      periodLabel: null,
      change: null,
      previousLabel: null,
      score: null,
      note: `No ${lga.name} figure yet`,
      breakdown: null,
    };
  }
  return {
    ic,
    value: v.value,
    periodLabel: v.period.label,
    change: v.prevValue != null ? v.value - v.prevValue : null,
    previousLabel: v.prevPeriod?.label ?? null,
    score: v.score,
    note: v.source === "facility" ? coverageLabel("facility", v.coverage) : `${lga.name} return`,
    breakdown: v.source === "facility" ? facilityBreakdown(data, ic, { periodId: v.period.id, lgaId: lga.id }) : null,
  };
}

/**
 * Headline figures at the top of a sector page: the indicators given a
 * featured position in Manage, statewide, or for one LGA when the page is
 * filtered to it.
 */
export default function FeaturedIndicators({
  data,
  c,
  sector,
  lga = null,
  canEdit = false,
}: {
  data: DashboardData;
  c: Computed;
  sector: Sector;
  lga?: Lga | null;
  canEdit?: boolean;
}) {
  const featured = featuredIndicators(c, sector);
  if (featured.length === 0) {
    if (!canEdit) return null;
    return (
      <section className="card card-pad text-sm text-zinc-500">
        <span className="font-semibold text-zinc-800 dark:text-zinc-100">No key figures chosen for {sector.name} yet.</span>{" "}
        Open an indicator under{" "}
        <Link href="/manage/indicators" className="font-semibold text-zinc-800 underline dark:text-zinc-100">
          Manage › Indicators
        </Link>
        , go to Settings and give it a position in “Featured on sector page”.
      </section>
    );
  }

  const tiles = featured.map((ic) => (lga ? lgaTile(data, c, ic, lga) : statewideTile(data, ic)));

  return (
    <section>
      <SectionTitle hint={lga ? `${lga.name} LGA, latest reported period` : "Statewide, latest reported period"}>
        Key figures
      </SectionTitle>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <Link
            key={t.ic.indicator.id}
            href={`/indicators/${t.ic.indicator.id}`}
            className="card card-pad group flex min-w-0 flex-col gap-2 transition-shadow hover:shadow-md"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 text-xs font-medium leading-snug text-zinc-600 group-hover:underline dark:text-zinc-300">
                {t.ic.indicator.name}
              </span>
              {t.score != null && <ScoreBadge score={t.score} />}
            </div>
            <div className="display text-3xl font-semibold tabular-nums text-zinc-950 dark:text-white">
              {formatIndicatorMetric(t.value, t.ic.indicator.unit)}
            </div>
            {t.breakdown && (
              <div className="text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-300" title={`By ${t.breakdown.label.toLowerCase()}`}>
                <span className="text-zinc-400">{t.breakdown.label}: </span>
                {t.breakdown.parts.map((part, i) => (
                  <span key={part.label} className="tabular-nums">
                    {i > 0 && <span className="text-zinc-400"> · </span>}
                    {part.label} <span className="font-semibold">{formatIndicatorMetric(part.value, t.ic.indicator.unit)}</span>
                  </span>
                ))}
              </div>
            )}
            <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-500">
              {/* Approval covers the statewide figure, so LGA tiles carry no mark. */}
              {!lga && t.ic.latest ? <VerifiedMark point={t.ic.latest} /> : null}
              <span>{t.periodLabel ?? "No data yet"}</span>
              {t.note && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{t.note}</span>
                </>
              )}
              {t.change != null && (
                <DeltaTag
                  value={t.change}
                  suffix={`vs ${t.previousLabel ?? "prior"}`}
                  direction={t.ic.indicator.direction}
                />
              )}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
