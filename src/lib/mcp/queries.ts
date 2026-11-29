import { rollupMethodLabel } from "../indicator-collection";
import { indicatorFrequency } from "../indicator-frequency";
import { delta, ratingFor, type IndicatorComputed, type ScorePair, type SeriesPoint } from "../scoring";
import type { CollectedAt, Lga, Mda, Result, Sector, TimePeriod } from "../types";
import type { McpContext } from "./context";

/**
 * Read-only views over the public dashboard data, shaped for MCP tool
 * results: compact, self-describing (units, targets, period labels) and
 * always carrying the canonical dashboard page URL.
 */

/** Thrown for an unknown id/slug; the server turns it into a tool error. */
export class NotFoundError extends Error {}

export const LIMITS = {
  /** longest free-text query or id accepted */
  queryLength: 200,
  searchResults: 20,
  listDefault: 25,
  listMax: 100,
  seriesDefault: 24,
  seriesMax: 120,
  breakdownDefault: 50,
  breakdownMax: 200,
} as const;

export type RecordType = "indicator" | "sector" | "lga" | "mda" | "facility";

const round = (v: number | null | undefined, digits: number): number | null => {
  if (v == null || Number.isNaN(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const score1 = (v: number | null | undefined) => round(v, 1);
const value3 = (v: number | null | undefined) => round(v, 3);
const norm = (s: string) => s.trim().toLowerCase();
const clamp = (v: number | undefined, fallback: number, max: number) =>
  Math.max(1, Math.min(max, Math.floor(v ?? fallback)));

function scoreBlock(pair: ScorePair) {
  return {
    score: score1(pair.score),
    previous_score: score1(pair.prevScore),
    change: score1(delta(pair)),
    rating: ratingFor(pair.score).label,
  };
}

const NO_SCORE: ScorePair = { score: null, prevScore: null };

/* ------------------------------------------------------------------ */
/* URLs                                                                */
/* ------------------------------------------------------------------ */

const urls = {
  /** the state overview page; `/` is the public landing page */
  home: (ctx: McpContext) => `${ctx.baseUrl}/overview`,
  indicator: (ctx: McpContext, id: string) => `${ctx.baseUrl}/indicators/${encodeURIComponent(id)}`,
  sector: (ctx: McpContext, slug: string) => `${ctx.baseUrl}/sectors/${encodeURIComponent(slug)}`,
  lga: (ctx: McpContext, id: string) => `${ctx.baseUrl}/lgas/${encodeURIComponent(id)}`,
  mda: (ctx: McpContext, id: string) => `${ctx.baseUrl}/mdas/${encodeURIComponent(id)}`,
  facility: (ctx: McpContext, id: string) => `${ctx.baseUrl}/entities/${encodeURIComponent(id)}`,
};

/* ------------------------------------------------------------------ */
/* Per-context indexes (the context is cached, so build these once)    */
/* ------------------------------------------------------------------ */

interface SearchDoc {
  id: string;
  title: string;
  url: string;
  name: string;
  text: string;
  bonus: number;
}

interface Indexes {
  periodById: Map<string, TimePeriod>;
  facilityRowsByIndicator: Map<string, Result[]>;
  facilityRowsByEntity: Map<string, Result[]>;
  docs: SearchDoc[];
}

const indexCache = new WeakMap<McpContext, Indexes>();

function indexes(ctx: McpContext): Indexes {
  let idx = indexCache.get(ctx);
  if (idx) return idx;
  const { data, computed } = ctx;
  const facilityRowsByIndicator = new Map<string, Result[]>();
  const facilityRowsByEntity = new Map<string, Result[]>();
  const push = (map: Map<string, Result[]>, key: string, row: Result) => {
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  };
  for (const r of data.results) {
    if (!r.entity_id) continue;
    push(facilityRowsByIndicator, r.indicator_id, r);
    push(facilityRowsByEntity, r.entity_id, r);
  }

  const docs: SearchDoc[] = [];
  for (const s of data.sectors) {
    docs.push({
      id: `sector:${s.slug}`,
      title: `${s.name} sector`,
      url: urls.sector(ctx, s.slug),
      name: norm(s.name),
      text: norm(`${s.slug} ${s.description ?? ""} sector`),
      bonus: 4,
    });
  }
  for (const l of data.lgas) {
    docs.push({
      id: `lga:${l.id}`,
      title: `${l.name} LGA`,
      url: urls.lga(ctx, l.id),
      name: norm(l.name),
      text: norm(`${l.zone ?? ""} lga local government area`),
      bonus: 3,
    });
  }
  for (const m of data.mdas) {
    docs.push({
      id: `mda:${m.id}`,
      title: m.abbreviation ? `${m.name} (${m.abbreviation})` : m.name,
      url: urls.mda(ctx, m.id),
      name: norm(m.name),
      text: norm(`${m.abbreviation ?? ""} ${m.description ?? ""} mda ministry department agency`),
      bonus: 2,
    });
  }
  for (const ic of computed.indicators) {
    const i = ic.indicator;
    docs.push({
      id: `indicator:${i.id}`,
      title: `${i.name} — ${ic.sector.name} indicator`,
      url: urls.indicator(ctx, i.id),
      name: norm(i.name),
      text: norm(
        `${i.description ?? ""} ${ic.domain.name} ${ic.thematicArea.name} ${ic.sector.name} ${i.unit ?? ""} indicator`
      ),
      bonus: 1,
    });
  }
  for (const e of computed.entityScores) {
    docs.push({
      id: `facility:${e.entity.id}`,
      title: `${e.entity.name} — ${e.entity.entity_type || "facility"}, ${e.lga.name} LGA`,
      url: urls.facility(ctx, e.entity.id),
      name: norm(e.entity.name),
      text: norm(`${e.entity.entity_type ?? ""} ${e.lga.name} ${e.mda.name} ${e.mda.abbreviation ?? ""} facility`),
      bonus: 0,
    });
  }

  idx = {
    periodById: new Map(data.timePeriods.map((p) => [p.id, p])),
    facilityRowsByIndicator,
    facilityRowsByEntity,
    docs,
  };
  indexCache.set(ctx, idx);
  return idx;
}

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

function findSector(ctx: McpContext, ref: string): Sector {
  const key = norm(ref);
  const sector = ctx.data.sectors.find((s) => s.slug === key || s.id === ref || norm(s.name) === key);
  if (!sector) {
    throw new NotFoundError(
      `No sector "${ref}". Available sector slugs: ${ctx.data.sectors.map((s) => s.slug).join(", ")}.`
    );
  }
  return sector;
}

function findLga(ctx: McpContext, ref: string): Lga {
  const key = norm(ref).replace(/\s+lga$/, "");
  const lga = ctx.data.lgas.find((l) => l.id === ref || norm(l.name) === key);
  if (!lga) throw new NotFoundError(`No LGA "${ref}". Call list_lgas for the ids and names of Abia's LGAs.`);
  return lga;
}

function findMda(ctx: McpContext, ref: string): Mda {
  const key = norm(ref);
  const mda = ctx.data.mdas.find(
    (m) => m.id === ref || norm(m.name) === key || (m.abbreviation && norm(m.abbreviation) === key)
  );
  if (!mda) throw new NotFoundError(`No MDA "${ref}". Call list_mdas, or search, for MDA ids.`);
  return mda;
}

function findIndicator(ctx: McpContext, id: string): IndicatorComputed {
  const ic = ctx.computed.indicatorById.get(id.trim());
  if (!ic) {
    throw new NotFoundError(
      `No published indicator with id "${id}". Use list_indicators or search to find indicator ids.`
    );
  }
  return ic;
}

/* ------------------------------------------------------------------ */
/* Indicators                                                          */
/* ------------------------------------------------------------------ */

function point(pt: SeriesPoint) {
  return {
    period: pt.period.label,
    start_date: pt.period.start_date,
    end_date: pt.period.end_date,
    value: value3(pt.abia),
    nigeria_value: value3(pt.nigeria),
    target: value3(pt.target),
    score: score1(pt.score),
    rating: ratingFor(pt.score).label,
    /** entered = statewide entry; rollup = combined from LGA/facility records; override = statewide value replacing a roll-up */
    source: pt.source,
    rollup: pt.rollup
      ? {
          value: value3(pt.rollup.value),
          method: pt.rollup.method,
          level: pt.rollup.level,
          reported: pt.rollup.coverage.reported,
          expected: pt.rollup.coverage.expected,
        }
      : null,
  };
}

function indicatorSummary(ctx: McpContext, ic: IndicatorComputed) {
  const i = ic.indicator;
  return {
    id: i.id,
    name: i.name,
    sector: ic.sector.slug,
    domain: ic.domain.name,
    unit: i.unit,
    direction: i.direction,
    frequency: indicatorFrequency(i, ic.thematicArea),
    collected_at: ic.collectedAt,
    target: value3(ic.latest?.target ?? i.target_value),
    latest: ic.latest
      ? {
          period: ic.latest.period.label,
          value: value3(ic.latest.abia),
          score: score1(ic.latest.score),
          rating: ratingFor(ic.latest.score).label,
        }
      : null,
    url: urls.indicator(ctx, i.id),
  };
}

export function listIndicators(
  ctx: McpContext,
  opts: { sector?: string; query?: string; collected_at?: CollectedAt; limit?: number; offset?: number }
) {
  let items = ctx.computed.indicators;
  if (opts.sector) {
    const sector = findSector(ctx, opts.sector);
    items = items.filter((ic) => ic.sector.id === sector.id);
  }
  if (opts.collected_at) items = items.filter((ic) => ic.collectedAt === opts.collected_at);
  const tokens = tokenize(opts.query ?? "");
  if (tokens.length) {
    items = items.filter((ic) => {
      const hay = norm(
        `${ic.indicator.name} ${ic.indicator.description ?? ""} ${ic.domain.name} ${ic.thematicArea.name}`
      );
      return tokens.every((t) => hay.includes(t));
    });
  }
  const sorted = [...items].sort(
    (a, b) => a.sector.sort_order - b.sector.sort_order || a.indicator.name.localeCompare(b.indicator.name)
  );
  const limit = clamp(opts.limit, LIMITS.listDefault, LIMITS.listMax);
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const page = sorted.slice(offset, offset + limit);
  return {
    total: sorted.length,
    offset,
    returned: page.length,
    has_more: offset + page.length < sorted.length,
    indicators: page.map((ic) => indicatorSummary(ctx, ic)),
  };
}

/** Latest record per facility for a facility-collected indicator. */
function facilityBreakdown(ctx: McpContext, ic: IndicatorComputed, limit: number) {
  const idx = indexes(ctx);
  const frequency = indicatorFrequency(ic.indicator, ic.thematicArea);
  const latest = new Map<string, { row: Result; period: TimePeriod }>();
  for (const row of idx.facilityRowsByIndicator.get(ic.indicator.id) ?? []) {
    const period = idx.periodById.get(row.time_period_id);
    if (!period || period.frequency !== frequency || !row.entity_id) continue;
    const prev = latest.get(row.entity_id);
    if (
      !prev ||
      period.start_date > prev.period.start_date ||
      (period.start_date === prev.period.start_date && (row.updated_at ?? "") >= (prev.row.updated_at ?? ""))
    ) {
      latest.set(row.entity_id, { row, period });
    }
  }
  const byEntity = new Map(ctx.computed.entityScores.map((e) => [e.entity.id, e]));
  const rows = [...latest]
    .map(([entityId, { row, period }]) => ({ e: byEntity.get(entityId), row, period }))
    .filter((x) => x.e)
    .sort((a, b) => a.e!.entity.name.localeCompare(b.e!.entity.name));
  return {
    total: rows.length,
    returned: Math.min(rows.length, limit),
    facilities: rows.slice(0, limit).map(({ e, row, period }) => ({
      facility_id: e!.entity.id,
      facility: e!.entity.name,
      lga: e!.lga.name,
      period: period.label,
      value: value3(row.abia_value),
      url: urls.facility(ctx, e!.entity.id),
    })),
  };
}

export function getIndicator(
  ctx: McpContext,
  id: string,
  opts: { series_limit?: number; breakdown_limit?: number } = {}
) {
  const ic = findIndicator(ctx, id);
  const i = ic.indicator;
  const seriesLimit = clamp(opts.series_limit, LIMITS.seriesDefault, LIMITS.seriesMax);
  const breakdownLimit = clamp(opts.breakdown_limit, LIMITS.breakdownDefault, LIMITS.breakdownMax);
  const mda = i.responsible_mda_id ? ctx.data.mdas.find((m) => m.id === i.responsible_mda_id) : undefined;

  const lgaValues = ctx.computed.lgaIndicators
    .filter((v) => v.ic.indicator.id === i.id)
    .sort((a, b) => a.lga.name.localeCompare(b.lga.name));

  return {
    id: i.id,
    name: i.name,
    description: i.description ?? null,
    sector: { slug: ic.sector.slug, name: ic.sector.name, url: urls.sector(ctx, ic.sector.slug) },
    thematic_area: ic.thematicArea.name,
    domain: {
      name: ic.domain.name,
      benchmark_nigeria: ic.domain.benchmark_nigeria ?? null,
      benchmark_target: ic.domain.benchmark_target ?? null,
    },
    unit: i.unit,
    value_type: i.value_type,
    score_options: i.score_options?.length ? i.score_options.map((o) => ({ label: o.label, value: o.value })) : null,
    direction: i.direction,
    target: {
      value: value3(i.target_value),
      source: i.target_source ?? null,
      per_lga: value3(i.lga_target_value),
      per_facility: value3(i.facility_target_value),
    },
    weight: i.weight,
    frequency: indicatorFrequency(i, ic.thematicArea),
    collected_at: ic.collectedAt,
    rollup_method: ic.collectedAt === "state" ? null : ic.rollupMethod,
    rollup_method_label: ic.collectedAt === "state" ? null : rollupMethodLabel(ic.rollupMethod),
    counts_toward_state_score: ic.reportsAtState,
    responsible_mda: mda
      ? { id: mda.id, name: mda.name, abbreviation: mda.abbreviation || null, url: urls.mda(ctx, mda.id) }
      : null,
    score: score1(ic.score),
    previous_score: score1(ic.prevScore),
    rating: ratingFor(ic.score).label,
    latest: ic.latest ? point(ic.latest) : null,
    previous: ic.previous ? point(ic.previous) : null,
    series_total: ic.series.length,
    /** statewide values, oldest first (the most recent `series_limit` periods) */
    series: ic.series.slice(-seriesLimit).map(point),
    lga_breakdown:
      lgaValues.length > 0
        ? {
            total: lgaValues.length,
            returned: Math.min(lgaValues.length, breakdownLimit),
            lgas: lgaValues.slice(0, breakdownLimit).map((v) => ({
              lga_id: v.lga.id,
              lga: v.lga.name,
              period: v.period.label,
              value: value3(v.value),
              target: value3(v.target),
              score: score1(v.score),
              rating: ratingFor(v.score).label,
              /** lga = LGA return; facility = rolled up from the LGA's facilities */
              source: v.source,
              reported: v.coverage.reported,
              expected: v.coverage.expected,
              url: urls.lga(ctx, v.lga.id),
            })),
          }
        : null,
    facility_breakdown: ic.collectedAt === "facility" ? facilityBreakdown(ctx, ic, breakdownLimit) : null,
    url: urls.indicator(ctx, i.id),
  };
}

/* ------------------------------------------------------------------ */
/* State and sectors                                                   */
/* ------------------------------------------------------------------ */

function sectorSummary(ctx: McpContext, s: Sector) {
  const items = ctx.computed.indicators.filter((ic) => ic.sector.id === s.id);
  return {
    slug: s.slug,
    name: s.name,
    ...scoreBlock(ctx.computed.sectorScores.get(s.id) ?? NO_SCORE),
    indicators: items.length,
    indicators_reporting: items.filter((ic) => ic.latest).length,
    url: urls.sector(ctx, s.slug),
  };
}

export function getStateOverview(ctx: McpContext, opts: { trend_points?: number } = {}) {
  const { data, computed } = ctx;
  const sectors = [...data.sectors].sort((a, b) => a.sort_order - b.sort_order);
  const trendPoints = clamp(opts.trend_points, 8, 40);
  const latestPeriods = computed.indicators
    .map((ic) => ic.latest?.period)
    .filter((p): p is TimePeriod => Boolean(p))
    .sort((a, b) => a.end_date.localeCompare(b.end_date));
  return {
    state: "Abia State, Nigeria",
    /** composite 0–100 score: unweighted mean of the sector scores */
    ...scoreBlock(computed.stateScore),
    latest_data_period: latestPeriods.at(-1)?.label ?? null,
    sectors: sectors.map((s) => sectorSummary(ctx, s)),
    /** quarterly composite, oldest first; each point is the score as of that quarter's end */
    trend: computed.trend
      .filter((t) => t.state != null)
      .slice(-trendPoints)
      .map((t) => ({ period: t.label, as_of: t.date, score: score1(t.state) })),
    counts: {
      sectors: data.sectors.length,
      indicators: computed.indicators.length,
      indicators_reporting: computed.indicators.filter((ic) => ic.latest).length,
      lgas: data.lgas.length,
      mdas: data.mdas.length,
      facilities: data.entities.length,
    },
    url: urls.home(ctx),
  };
}

export function listSectors(ctx: McpContext) {
  const sectors = [...ctx.data.sectors].sort((a, b) => a.sort_order - b.sort_order);
  return {
    total: sectors.length,
    sectors: sectors.map((s) => ({ ...sectorSummary(ctx, s), description: s.description || null })),
  };
}

export function getSector(ctx: McpContext, ref: string) {
  const { data, computed } = ctx;
  const s = findSector(ctx, ref);
  const inSector = computed.indicators.filter((ic) => ic.sector.id === s.id);

  const featured = inSector
    .filter((ic) => ic.indicator.featured_rank != null)
    .sort((a, b) => (a.indicator.featured_rank ?? 0) - (b.indicator.featured_rank ?? 0));
  // No featured indicators set: fall back to the heaviest ones that have data.
  const headline = featured.length
    ? featured
    : inSector
        .filter((ic) => ic.latest)
        .sort((a, b) => b.indicator.weight - a.indicator.weight || a.indicator.name.localeCompare(b.indicator.name))
        .slice(0, 6);

  const thematicAreas = data.thematicAreas
    .filter((t) => t.sector_id === s.id)
    .map((t) => {
      const domains = data.domains.filter((d) => d.thematic_area_id === t.id);
      return {
        id: t.id,
        name: t.name,
        description: t.description || null,
        weight: t.weight,
        ...scoreBlock(computed.thematicScores.get(t.id) ?? NO_SCORE),
        domains: domains.map((d) => ({
          id: d.id,
          name: d.name,
          weight: d.weight,
          score: score1(computed.domainScores.get(d.id)?.score),
          rating: ratingFor(computed.domainScores.get(d.id)?.score ?? null).label,
          benchmark_nigeria: d.benchmark_nigeria ?? null,
          benchmark_target: d.benchmark_target ?? null,
          indicators: inSector.filter((ic) => ic.domain.id === d.id).length,
        })),
      };
    })
    // A thematic area whose every domain is unpublished has nothing public to show.
    .filter((t) => t.domains.length > 0);

  return {
    slug: s.slug,
    name: s.name,
    description: s.description || null,
    ...scoreBlock(computed.sectorScores.get(s.id) ?? NO_SCORE),
    indicators: inSector.length,
    indicators_reporting: inSector.filter((ic) => ic.latest).length,
    headline_indicators: headline.map((ic) => indicatorSummary(ctx, ic)),
    thematic_areas: thematicAreas,
    key_facts: data.sectorFacts
      .filter((f) => f.sector_id === s.id)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((f) => ({ label: f.label, value: f.value, caption: f.caption, source: f.source })),
    mdas: computed.mdaScores
      .filter((m) => m.sector.id === s.id)
      .map((m) => ({
        id: m.mda.id,
        name: m.mda.name,
        abbreviation: m.mda.abbreviation || null,
        facilities: m.entityCount,
        score: score1(m.score),
        url: urls.mda(ctx, m.mda.id),
      })),
    url: urls.sector(ctx, s.slug),
  };
}

/* ------------------------------------------------------------------ */
/* LGAs, MDAs, facilities                                              */
/* ------------------------------------------------------------------ */

export function listLgas(ctx: McpContext) {
  const { computed, data } = ctx;
  return {
    total: computed.lgaScores.length,
    /** ordered best composite score first; LGAs with no data last */
    lgas: computed.lgaScores.map((l) => ({
      id: l.lga.id,
      name: l.lga.name,
      zone: l.lga.zone || null,
      population: l.lga.population || null,
      ...scoreBlock(l),
      /** LGA-level indicator values behind the composite */
      readings: l.readings,
      facilities: data.entities.filter((e) => e.lga_id === l.lga.id).length,
      url: urls.lga(ctx, l.lga.id),
    })),
  };
}

function facilitySummary(ctx: McpContext, e: McpContext["computed"]["entityScores"][number]) {
  return {
    id: e.entity.id,
    name: e.entity.name,
    type: e.entity.entity_type || null,
    lga: e.lga.name,
    mda: e.mda.abbreviation || e.mda.name,
    score: score1(e.score),
    rating: ratingFor(e.score).label,
    url: urls.facility(ctx, e.entity.id),
  };
}

export function getLga(ctx: McpContext, ref: string, opts: { limit?: number } = {}) {
  const { computed } = ctx;
  const lga = findLga(ctx, ref);
  const limit = clamp(opts.limit, LIMITS.breakdownDefault, LIMITS.breakdownMax);
  const lc = computed.lgaScores.find((l) => l.lga.id === lga.id);
  const values = computed.lgaIndicators
    .filter((v) => v.lga.id === lga.id)
    .sort(
      (a, b) =>
        a.ic.sector.sort_order - b.ic.sector.sort_order || a.ic.indicator.name.localeCompare(b.ic.indicator.name)
    );
  const facilities = computed.entityScores.filter((e) => e.lga.id === lga.id);
  return {
    id: lga.id,
    name: lga.name,
    zone: lga.zone || null,
    population: lga.population || null,
    /** weighted mean of the LGA- and facility-collected indicators measured in this LGA */
    ...scoreBlock(lc ?? NO_SCORE),
    rank: lc?.score != null ? computed.lgaScores.findIndex((l) => l.lga.id === lga.id) + 1 : null,
    lgas_ranked: computed.lgaScores.filter((l) => l.score != null).length,
    indicators_total: values.length,
    indicators: values.slice(0, limit).map((v) => ({
      indicator_id: v.ic.indicator.id,
      indicator: v.ic.indicator.name,
      sector: v.ic.sector.slug,
      unit: v.ic.indicator.unit,
      direction: v.ic.indicator.direction,
      period: v.period.label,
      value: value3(v.value),
      target: value3(v.target),
      score: score1(v.score),
      rating: ratingFor(v.score).label,
      previous_value: value3(v.prevValue),
      source: v.source,
      reported: v.coverage.reported,
      expected: v.coverage.expected,
      url: urls.indicator(ctx, v.ic.indicator.id),
    })),
    facilities_total: facilities.length,
    facilities: facilities.slice(0, limit).map((e) => facilitySummary(ctx, e)),
    url: urls.lga(ctx, lga.id),
  };
}

export function listMdas(ctx: McpContext, opts: { sector?: string } = {}) {
  const sector = opts.sector ? findSector(ctx, opts.sector) : null;
  const mdas = ctx.computed.mdaScores
    .filter((m) => !sector || m.sector.id === sector.id)
    .sort((a, b) => a.mda.name.localeCompare(b.mda.name));
  return {
    total: mdas.length,
    mdas: mdas.map((m) => ({
      id: m.mda.id,
      name: m.mda.name,
      abbreviation: m.mda.abbreviation || null,
      sector: m.sector.slug,
      facilities: m.entityCount,
      score: score1(m.score),
      rating: ratingFor(m.score).label,
      url: urls.mda(ctx, m.mda.id),
    })),
  };
}

export function getMda(ctx: McpContext, ref: string, opts: { limit?: number } = {}) {
  const { computed } = ctx;
  const mda = findMda(ctx, ref);
  const limit = clamp(opts.limit, LIMITS.breakdownDefault, LIMITS.breakdownMax);
  const mc = computed.mdaScores.find((m) => m.mda.id === mda.id);
  const sector = ctx.data.sectors.find((s) => s.id === mda.sector_id);
  const facilities = computed.entityScores.filter((e) => e.mda.id === mda.id);
  const responsible = computed.indicators.filter((ic) => ic.indicator.responsible_mda_id === mda.id);
  return {
    id: mda.id,
    name: mda.name,
    abbreviation: mda.abbreviation || null,
    description: mda.description || null,
    sector: sector ? { slug: sector.slug, name: sector.name, url: urls.sector(ctx, sector.slug) } : null,
    /** unweighted mean of the MDA's facility scores; null when it has no scored facilities */
    ...scoreBlock(mc ?? NO_SCORE),
    responsible_indicators_total: responsible.length,
    responsible_indicators: responsible.slice(0, limit).map((ic) => indicatorSummary(ctx, ic)),
    facilities_total: facilities.length,
    /** best score first */
    facilities: facilities.slice(0, limit).map((e) => facilitySummary(ctx, e)),
    url: urls.mda(ctx, mda.id),
  };
}

export function getFacility(ctx: McpContext, id: string) {
  const idx = indexes(ctx);
  const e = ctx.computed.entityScores.find((x) => x.entity.id === id.trim());
  if (!e) throw new NotFoundError(`No facility with id "${id}". Use search to find facility ids.`);

  // Latest record per indicator at this facility (public indicators only).
  const latest = new Map<string, { row: Result; period: TimePeriod }>();
  for (const row of idx.facilityRowsByEntity.get(e.entity.id) ?? []) {
    const ic = ctx.computed.indicatorById.get(row.indicator_id);
    const period = idx.periodById.get(row.time_period_id);
    if (!ic || !period || period.frequency !== indicatorFrequency(ic.indicator, ic.thematicArea)) continue;
    const prev = latest.get(row.indicator_id);
    if (!prev || period.start_date >= prev.period.start_date) latest.set(row.indicator_id, { row, period });
  }
  const hasPosition = e.entity.latitude != null && e.entity.longitude != null;
  return {
    id: e.entity.id,
    name: e.entity.name,
    type: e.entity.entity_type || null,
    sector: { slug: e.sector.slug, name: e.sector.name },
    mda: { id: e.mda.id, name: e.mda.name, url: urls.mda(ctx, e.mda.id) },
    lga: { id: e.lga.id, name: e.lga.name, url: urls.lga(ctx, e.lga.id) },
    location: hasPosition ? { latitude: e.entity.latitude, longitude: e.entity.longitude } : null,
    properties: e.entity.properties ?? {},
    /** weighted mean of this facility's latest indicator scores */
    ...scoreBlock(e),
    latest_values: [...latest]
      .map(([indicatorId, { row, period }]) => {
        const ic = ctx.computed.indicatorById.get(indicatorId)!;
        return {
          indicator_id: indicatorId,
          indicator: ic.indicator.name,
          unit: ic.indicator.unit,
          period: period.label,
          value: value3(row.abia_value),
        };
      })
      .sort((a, b) => a.indicator.localeCompare(b.indicator))
      .slice(0, LIMITS.breakdownMax),
    url: urls.facility(ctx, e.entity.id),
  };
}

/* ------------------------------------------------------------------ */
/* search / fetch (the shapes OpenAI's connectors expect)              */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set(["the", "of", "in", "for", "and", "a", "an", "to", "on", "is", "what", "state", "abia"]);

function tokenize(query: string): string[] {
  const all = norm(query.slice(0, LIMITS.queryLength))
    .split(/[^\p{L}\p{N}%]+/u)
    .filter((t) => t.length > 1);
  const kept = all.filter((t) => !STOPWORDS.has(t));
  // A query made only of stopwords ("Abia State") should still match something.
  return kept.length ? kept : all;
}

export interface SearchResult {
  id: string;
  title: string;
  url: string;
}

export function search(ctx: McpContext, query: string): { results: SearchResult[] } {
  const q = norm(query.slice(0, LIMITS.queryLength));
  const tokens = tokenize(query);
  if (!tokens.length) return { results: [] };

  const scoreDoc = (doc: SearchDoc, requireAll: boolean): number => {
    let s = 0;
    let hits = 0;
    for (const t of tokens) {
      if (doc.name.includes(t)) {
        s += 10;
        hits++;
      } else if (doc.text.includes(t)) {
        s += 3;
        hits++;
      }
    }
    if (hits === 0 || (requireAll && hits < tokens.length)) return 0;
    if (doc.name === q) s += 100;
    else if (doc.name.startsWith(q)) s += 40;
    else if (doc.name.includes(q)) s += 25;
    return s + doc.bonus;
  };

  const rank = (requireAll: boolean) =>
    indexes(ctx)
      .docs.map((doc) => ({ doc, s: scoreDoc(doc, requireAll) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.doc.title.localeCompare(b.doc.title));

  let ranked = rank(true);
  if (!ranked.length && tokens.length > 1) ranked = rank(false);
  return {
    results: ranked.slice(0, LIMITS.searchResults).map(({ doc }) => ({
      id: doc.id,
      title: doc.title,
      url: doc.url,
    })),
  };
}

export interface FetchedDocument {
  id: string;
  title: string;
  text: string;
  url: string;
  metadata: Record<string, string>;
}

const RECORD_TYPES: RecordType[] = ["indicator", "sector", "lga", "mda", "facility"];

/** Full record for an id returned by `search` (`<type>:<id>`). */
export function fetchDocument(ctx: McpContext, rawId: string): FetchedDocument {
  const id = rawId.trim();
  const sep = id.indexOf(":");
  const type = (sep > 0 ? id.slice(0, sep) : "") as RecordType;
  const ref = sep > 0 ? id.slice(sep + 1) : "";
  if (!RECORD_TYPES.includes(type) || !ref) {
    throw new NotFoundError(
      `Unrecognised id "${rawId}". Ids come from the search tool and look like "indicator:<id>", "sector:<slug>", "lga:<id>", "mda:<id>" or "facility:<id>".`
    );
  }

  let record: { name: string; url: string } & Record<string, unknown>;
  let kind: string;
  switch (type) {
    case "indicator":
      record = getIndicator(ctx, ref, { series_limit: LIMITS.seriesMax, breakdown_limit: LIMITS.breakdownMax });
      kind = "Indicator";
      break;
    case "sector":
      record = getSector(ctx, ref);
      kind = "Sector";
      break;
    case "lga":
      record = getLga(ctx, ref, { limit: LIMITS.breakdownMax });
      kind = "Local Government Area";
      break;
    case "mda":
      record = getMda(ctx, ref, { limit: LIMITS.breakdownMax });
      kind = "Ministry, Department or Agency";
      break;
    default:
      record = getFacility(ctx, ref);
      kind = "Facility";
  }

  const title = `${record.name} — ${kind}, Abia State Dashboard`;
  const text = [
    `${kind}: ${record.name}`,
    `Source: Abia State Dashboard — ${record.url}`,
    "Scores are 0–100 against target (>=95 Excellent, >=70 Meets expectation, >=50 Close, <50 Off track); null means not yet reported.",
    "",
    JSON.stringify(record, null, 1),
  ].join("\n");
  return {
    id,
    title,
    text,
    url: record.url,
    metadata: { type, source: "Abia State Dashboard" },
  };
}

/* ------------------------------------------------------------------ */
/* Scoring method                                                      */
/* ------------------------------------------------------------------ */

export function explainScoring(baseUrl: string) {
  return {
    summary:
      "Every reported value is converted to a 0–100 performance score against its target, so indicators with different units can be combined. Scores roll up by weighted mean from indicator to domain, thematic area, sector and the state composite.",
    indicator_score: {
      higher_is_better: "score = 100 × value ÷ target, capped at 100",
      lower_is_better: "score = 100 when value ≤ target, otherwise 100 × target ÷ value",
      no_score_when: "the indicator has no target (or a target of zero or less), or the value is negative",
      target: "the indicator's target, unless a period-specific target was recorded with the result",
    },
    rating_bands: [
      { min_score: 95, label: "Excellent" },
      { min_score: 70, label: "Meets expectation" },
      { min_score: 50, label: "Close" },
      { min_score: 0, label: "Off track" },
      { min_score: null, label: "Not yet reported" },
    ],
    rollups: {
      domain: "weighted mean of its indicators' latest scores (indicator weights)",
      thematic_area: "weighted mean of its domains (domain weights)",
      sector: "weighted mean of its thematic areas (thematic-area weights)",
      state: "unweighted mean of the sector scores",
      previous_score: "the same roll-up using each indicator's previous reporting period",
      trend:
        "quarterly: each point takes every indicator's latest score on or before the quarter's end, combines them by indicator weight within each sector, then averages the sectors",
    },
    missing_data:
      'An indicator with no reported value is skipped, never counted as zero: it is left out of the weighted mean and shown as "Not yet reported". A composite is null only when nothing beneath it has been reported.',
    collection_levels: {
      state: "one statewide value per period; that value is the statewide figure",
      lga: "one return per LGA per period, rolled up into the statewide figure",
      facility: "one record per facility per period, rolled up to its LGA and to the statewide figure",
    },
    rollup_methods: {
      average: "mean of the reported values",
      weighted_average: "LGA values weighted by LGA population (facility records are averaged within each LGA first)",
      sum: "total of the reported values",
      count: "number of records meeting the indicator's condition (a threshold or a set of qualifying answers); a facility scores 100 if it meets the condition, else 0",
      max: "highest reported value",
      min: "lowest reported value",
      none: "not rolled up: shown on LGA and facility pages only and excluded from statewide scores",
    },
    rollup_targets:
      "For sum and count roll-ups the statewide target is shared between LGAs by population unless a per-LGA target is set. Facility scores use the per-facility target, or the statewide target for rates.",
    overrides:
      'A statewide value entered for an LGA- or facility-collected indicator overrides the roll-up for that period. Tool results mark such points with source "override" and still report the computed roll-up alongside; "rollup" marks figures combined from LGA or facility records and "entered" marks plain statewide entries.',
    lga_score:
      "An LGA's composite is the weighted mean of every LGA- or facility-collected indicator measured in it (LGA returns and facility roll-ups).",
    facility_and_mda_scores:
      "A facility's score is the weighted mean of its latest indicator scores; an MDA's score is the unweighted mean of its facilities' scores.",
    publication:
      "Only published indicators and domains are included, both in what these tools return and in the scores themselves.",
    url: `${baseUrl}/`,
  };
}
