import { PROVISIONAL_NOTICE_BODY, PROVISIONAL_NOTICE_TITLE } from "./types";
import { DataUnavailableError, isDataProvisional, loadDashboardData } from "./datasource";
import { indicatorFrequency } from "./indicator-frequency";
import { computeDashboard, ratingFor, type Computed, type IndicatorComputed, type SeriesPoint } from "./scoring";
import type { DashboardData, TimePeriod } from "./types";

/**
 * The public view of the dashboard: what the landing page and the open data
 * API (/api/v1) are allowed to show.
 *
 * `computeDashboard` already leaves out unpublished indicators and domains.
 * On top of that, nothing here returns who entered a value, free-text notes
 * or override reasons — those stay inside the Manage console.
 */

export interface PublicSnapshot {
  data: DashboardData;
  c: Computed;
}

/**
 * Reads the database for the open data API. Throws `DataUnavailableError`
 * when it cannot be read, so a route answers 503 instead of returning empty
 * lists that would look like "nothing has been reported".
 */
export async function loadPublicSnapshot(): Promise<PublicSnapshot> {
  const data = await loadDashboardData();
  if (!data.available) throw new DataUnavailableError();
  // c.data is the snapshot without disabled agencies and what they are responsible for.
  const c = computeDashboard(data);
  return { data: c.data, c };
}

export function publicMeta(snapshot: PublicSnapshot) {
  return {
    generated_at: new Date().toISOString(),
    latest_period_end: latestDataDate(snapshot.c),
    /** "provisional" until the responsible agencies have confirmed the figures */
    data_status: isDataProvisional() ? "provisional" : "confirmed",
    ...(isDataProvisional() ? { data_note: `${PROVISIONAL_NOTICE_TITLE} ${PROVISIONAL_NOTICE_BODY}` } : {}),
  };
}

/** End date of the most recent period any published indicator reports. */
export function latestDataDate(c: Computed): string | null {
  const latest = c.indicators
    .map((i) => i.latest?.period.end_date ?? "")
    .reduce((a, b) => (b > a ? b : a), "");
  return latest || null;
}

function publicPeriod(period: TimePeriod) {
  return {
    label: period.label,
    frequency: period.frequency,
    start_date: period.start_date,
    end_date: period.end_date,
  };
}

function publicPoint(point: SeriesPoint) {
  return {
    period: publicPeriod(point.period),
    value: point.abia,
    nigeria_value: point.nigeria,
    target: point.target,
    score: point.score == null ? null : Math.round(point.score * 10) / 10,
    /** entered = reported statewide, rollup = combined from LGAs or facilities, override = set by hand over a roll-up */
    source: point.source,
  };
}

export function publicIndicator(ic: IndicatorComputed, origin: string) {
  const i = ic.indicator;
  const mda = i.responsible_mda_id ? ic_mda(ic, i.responsible_mda_id) : null;
  return {
    id: i.id,
    name: i.name,
    description: i.description ?? null,
    sector: { slug: ic.sector.slug, name: ic.sector.name },
    thematic_area: ic.thematicArea.name,
    domain: ic.domain.name,
    unit: i.unit,
    value_type: i.value_type,
    direction: i.direction,
    frequency: indicatorFrequency(i),
    collected_at: ic.collectedAt,
    rollup_method: ic.collectedAt === "state" ? null : ic.rollupMethod,
    target: { value: ic.latest?.target ?? i.target_value ?? null, source: i.target_source ?? null },
    responsible_mda: mda,
    latest: ic.latest ? publicPoint(ic.latest) : null,
    rating: ic.latest ? ratingFor(ic.score).label : "Not yet reported",
    url: `${origin}/indicators/${i.id}`,
  };
}

function ic_mda(ic: IndicatorComputed, mdaId: string) {
  const mda = icData.get(ic)?.mdas.find((m) => m.id === mdaId);
  return mda ? { id: mda.id, name: mda.name, abbreviation: mda.abbreviation || null } : null;
}

/** Lets publicIndicator resolve an MDA without threading `data` through every call. */
const icData = new WeakMap<IndicatorComputed, DashboardData>();

export function publicIndicators(snapshot: PublicSnapshot, origin: string) {
  for (const ic of snapshot.c.indicators) icData.set(ic, snapshot.data);
  return snapshot.c.indicators.map((ic) => publicIndicator(ic, origin));
}

export function publicIndicatorDetail(snapshot: PublicSnapshot, id: string, origin: string) {
  const ic = snapshot.c.indicatorById.get(id);
  if (!ic) return null;
  icData.set(ic, snapshot.data);
  return {
    ...publicIndicator(ic, origin),
    series: ic.series.map(publicPoint),
    lga_breakdown: snapshot.c.lgaIndicators
      .filter((row) => row.ic.indicator.id === id)
      .map((row) => ({
        lga: { id: row.lga.id, name: row.lga.name },
        period: publicPeriod(row.period),
        value: row.value,
        target: row.target,
        score: row.score == null ? null : Math.round(row.score * 10) / 10,
        source: row.source,
        coverage: row.coverage,
      })),
  };
}

function roundScore(score: number | null): number | null {
  return score == null ? null : Math.round(score * 10) / 10;
}

export function publicSectors(snapshot: PublicSnapshot, origin: string) {
  const { data, c } = snapshot;
  return data.sectors.map((sector) => {
    const pair = c.sectorScores.get(sector.id) ?? { score: null, prevScore: null };
    const indicators = c.indicators.filter((ic) => ic.sector.id === sector.id);
    return {
      slug: sector.slug,
      name: sector.name,
      description: sector.description ?? null,
      score: roundScore(pair.score),
      previous_score: roundScore(pair.prevScore),
      rating: ratingFor(pair.score).label,
      indicators: indicators.length,
      indicators_reported: indicators.filter((ic) => ic.latest).length,
      url: `${origin}/sectors/${sector.slug}`,
    };
  });
}

export function publicState(snapshot: PublicSnapshot) {
  const { c } = snapshot;
  return {
    score: roundScore(c.stateScore.score),
    previous_score: roundScore(c.stateScore.prevScore),
    rating: ratingFor(c.stateScore.score).label,
    indicators: c.indicators.length,
    indicators_reported: c.indicators.filter((ic) => ic.latest).length,
  };
}

export function publicLgas(snapshot: PublicSnapshot, origin: string) {
  return snapshot.c.lgaScores.map((row) => ({
    id: row.lga.id,
    name: row.lga.name,
    zone: row.lga.zone ?? null,
    population: row.lga.population ?? null,
    score: roundScore(row.score),
    previous_score: roundScore(row.prevScore),
    rating: ratingFor(row.score).label,
    url: `${origin}/lgas/${row.lga.id}`,
  }));
}
