/**
 * The Abia Scorecard Digest: the Monday PDF sent to subscribers, covering the week before.
 *
 * Cover, state overview, then one section per sector that has a flagged
 * Sector Dashboard thematic area. Print-first: ink, greys and Abia red only,
 * with red reserved for "Off track", so it reads in black and white. Ratings
 * are shown as a four-block meter plus the word, never by colour alone.
 *
 * Set in Source Serif 4 (headings, figures) and Inter (everything else), both
 * SIL Open Font License, embedded from public/fonts/pdf. Only the Latin subset
 * is embedded, so stick to its glyphs (no arrows or box-drawing characters).
 */
import { join } from "node:path";
import { Circle, Document, Font, Image, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import { digestWeek } from "./digest-week";
import { describeSource } from "./indicator-collection";
import type { Computed, IndicatorComputed } from "./scoring";
import { delta, fmt, fmtValue, ratingFor } from "./scoring";
import { isSectorDashboardThematic } from "./sector-dashboard";
import type { ThematicArea } from "./types";

export const DIGEST_NAME = "Abia Scorecard Digest";

// Never break a word across lines: hyphenated names and figures read badly in a report.
Font.registerHyphenationCallback((word) => [word]);

const LOGO_PATH = join(process.cwd(), "public", "abia-logo-print.png");

const FONT_DIR = join(process.cwd(), "public", "fonts", "pdf");
// One family name per file, so a style picks its weight by name alone.
Font.register({ family: "DigestSans", src: join(FONT_DIR, "inter-latin-400-normal.woff") });
Font.register({ family: "DigestSans-Bold", src: join(FONT_DIR, "inter-latin-600-normal.woff") });
Font.register({ family: "DigestSerif", src: join(FONT_DIR, "source-serif-4-latin-400-normal.woff") });
Font.register({ family: "DigestSerif-Bold", src: join(FONT_DIR, "source-serif-4-latin-600-normal.woff") });

const INK = "#14181f";
const BODY = "#2b313c";
const MUTED = "#4a5260";
const FAINT = "#5a6270";
const RULE = "#c9cdd4";
const RULE_SOFT = "#dfe2e7";
const TRACK = "#e6e8ec";
const ABIA_RED = "#8f1a22";

/** The score that "meets expectation": marked with a tick on every bar. */
const MEETS = 70;

const s = StyleSheet.create({
  page: {
    paddingTop: 66,
    paddingBottom: 56,
    paddingHorizontal: 42,
    fontFamily: "DigestSans",
    fontSize: 9,
    color: INK,
  },
  runningHead: {
    position: "absolute",
    top: 30,
    left: 42,
    right: 42,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingBottom: 8,
    borderBottom: `0.75 solid ${INK}`,
  },
  runningTitle: { flex: 1, fontFamily: "DigestSans-Bold", fontSize: 8, letterSpacing: 1.1, textTransform: "uppercase" },
  footer: {
    position: "absolute",
    bottom: 26,
    left: 42,
    right: 42,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 7,
    borderTop: `0.75 solid ${INK}`,
    fontSize: 8,
    color: FAINT,
  },
  kicker: { fontFamily: "DigestSans-Bold", fontSize: 8, letterSpacing: 1.5, textTransform: "uppercase", color: ABIA_RED },
  headline: { marginTop: 7, fontFamily: "DigestSerif-Bold", fontSize: 19, lineHeight: 1.22, color: INK },
  h2Row: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingBottom: 6 },
  h2: { fontFamily: "DigestSerif-Bold", fontSize: 13, color: INK },
  h2Note: { fontSize: 8, color: MUTED },
  section: { marginTop: 20 },
  headRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 4.5,
    borderTop: `1.1 solid ${INK}`,
    borderBottom: `0.75 solid ${INK}`,
  },
  headCell: { fontFamily: "DigestSans-Bold", fontSize: 7.5, letterSpacing: 0.6, textTransform: "uppercase", color: MUTED },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 5.5, borderBottom: `0.75 solid ${RULE_SOFT}` },
  bold: { fontFamily: "DigestSans-Bold" },
  sub: { marginTop: 1.5, fontSize: 7.5, color: FAINT },
  label: { fontFamily: "DigestSans-Bold", fontSize: 7.5, letterSpacing: 0.6, textTransform: "uppercase", color: MUTED },
  kpiValue: { fontFamily: "DigestSerif-Bold", fontSize: 25, lineHeight: 1, color: INK },
  kpiNote: { marginTop: 4, fontSize: 8, lineHeight: 1.35, color: MUTED },
});

/* ------------------------------ helpers ------------------------------ */

type Pair = { score: number | null; prevScore: number | null };

/** 0 = not reported, 1 = off track … 4 = excellent. */
function level(score: number | null): 0 | 1 | 2 | 3 | 4 {
  if (score == null) return 0;
  if (score >= 95) return 4;
  if (score >= MEETS) return 3;
  if (score >= 50) return 2;
  return 1;
}

/** Red only for "Off track"; grey for "Not yet reported"; ink otherwise. */
function toneFor(score: number | null): string {
  const l = level(score);
  return l === 1 ? ABIA_RED : l === 0 ? FAINT : INK;
}

function scoreText(score: number | null, digits = 1): string {
  // A score that has not been reported yet prints as 0; its rating still says "Not yet reported".
  return score == null ? "0" : fmt(score, digits);
}

function deltaText(pair: Pair): string {
  const d = delta(pair);
  if (d == null) return "0";
  if (Math.abs(d) < 0.05) return "steady";
  return `${d > 0 ? "+" : "-"}${fmt(Math.abs(d), 1)}`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function sectorDashboardScore(c: Computed, thematics: ThematicArea[]): number | null {
  const scores = thematics
    .map((t) => c.thematicScores.get(t.id)?.score)
    .filter((v): v is number => v != null);
  if (scores.length === 0) return null;
  return scores.reduce((a, b) => a + b, 0) / scores.length;
}

/** Headline finding for the state overview, written from the scores. */
export function stateHeadline(c: Computed): string {
  const score = c.stateScore.score;
  if (score == null) return "The State Performance Index has not yet been reported.";
  const d = delta(c.stateScore);
  const verb = d == null ? "stands at" : Math.abs(d) < 0.05 ? "held steady at" : d > 0 ? "rose to" : "fell to";

  const pairs = c.data.sectors.map((sec) => ({
    name: sec.name,
    pair: c.sectorScores.get(sec.id) ?? { score: null, prevScore: null },
  }));
  const compared = pairs.filter((p) => delta(p.pair) != null);
  const improving = compared.filter((p) => (delta(p.pair) ?? 0) >= 0.05).length;
  const scored = pairs.filter((p) => p.pair.score != null).sort((a, b) => (a.pair.score ?? 0) - (b.pair.score ?? 0));
  const worst = scored.length > 1 ? scored[0] : null;

  const clauses: string[] = [];
  if (compared.length > 0) clauses.push(`${improving} of ${plural(compared.length, "sector")} improving`);
  if (worst) clauses.push(`${worst.name} the furthest from target`);
  const tail = clauses.length ? `, with ${clauses.join(" and ")}` : "";
  return `The State Performance Index ${verb} ${fmt(score, 1)}${tail}.`;
}

/** Headline finding for one sector, written from its indicator scores. */
export function sectorHeadline(name: string, score: number | null, indicators: IndicatorComputed[]): string {
  if (score == null) return `${name} has not yet reported enough results to be scored.`;
  const phrase = ["", "is off track at", "is close to target at", "meets expectation at", "is rated excellent at"][level(score)];
  const scored = indicators.filter((i) => i.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const best = scored[0];
  const worst = scored[scored.length - 1];
  const detail =
    best && worst && best !== worst && (best.score ?? 0) - (worst.score ?? 0) >= 1
      ? `: ${best.indicator.name} is nearest its target, and ${worst.indicator.name} is the furthest behind`
      : "";
  return `${name} ${phrase} ${fmt(score, 1)}${detail}.`;
}

/** "31% against a target of 80%" for one indicator, or null without a value. */
function againstTarget(i: IndicatorComputed): string | null {
  if (!i.latest) return null;
  const value = fmtValue(i.latest.abia, i.indicator.unit);
  return i.latest.target == null ? value : `${value} against a target of ${fmtValue(i.latest.target, i.indicator.unit)}`;
}

/** Up to three points worth a reader's attention: the two weakest, then the strongest. */
function standouts(indicators: IndicatorComputed[]): string[] {
  const scored = indicators
    .filter((i) => i.score != null && i.latest)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  if (scored.length === 0) return [];
  const weakest = scored.slice(0, Math.min(2, Math.max(1, scored.length - 1)));
  const strongest = scored.length > weakest.length ? scored[scored.length - 1] : null;
  const line = (i: IndicatorComputed, lead: string) =>
    `${lead}: ${i.indicator.name}, ${againstTarget(i)} (score ${fmt(i.score ?? 0, 0)}).`;
  return [
    ...weakest.map((i, n) => line(i, n === 0 ? "Furthest from target" : "Also behind")),
    ...(strongest ? [line(strongest, "Strongest result")] : []),
  ];
}

/** Abia value with a provenance marker: † manual override, * rolled up. */
function valueText(i: IndicatorComputed): string {
  // Not reported yet prints as 0 (in the indicator's unit), like the scores.
  const text = fmtValue(i.latest?.abia ?? 0, i.indicator.unit);
  if (i.latest?.source === "override") return `${text} †`;
  if (i.latest?.source === "rollup") return `${text} *`;
  return text;
}

/* ----------------------------- components ----------------------------- */

function Seal({ size }: { size: number }) {
  return (
    <>
      {/* React PDF's Image is not a DOM image, so the jsx-a11y alt rule does not apply. */}
      {/* eslint-disable-next-line jsx-a11y/alt-text */}
      <Image src={LOGO_PATH} style={{ width: size, height: size * 1.024 }} />
    </>
  );
}

function RunningHead({ week }: { week: string }) {
  return (
    <View style={s.runningHead} fixed>
      <Seal size={20} />
      <Text style={s.runningTitle}>{DIGEST_NAME}</Text>
      <Text style={{ fontSize: 8, color: MUTED }}>Week of {week}</Text>
    </View>
  );
}

function Footer({ issued }: { issued: string }) {
  return (
    <View style={s.footer} fixed>
      <Text>Source: Abia State Executive Dashboard · dashboard.abiaworkspace.com · Generated {issued}</Text>
      <Text style={{ fontFamily: "DigestSans-Bold", color: INK }} render={({ pageNumber }) => `${pageNumber}`} />
    </View>
  );
}

/** Four blocks, filled to the rating band. Drawn, not typed, so it prints in any font. */
function Meter({ score }: { score: number | null }) {
  const l = level(score);
  const tone = toneFor(score);
  return (
    <View style={{ flexDirection: "row", gap: 1.5 }}>
      {[1, 2, 3, 4].map((n) => (
        <View
          key={n}
          style={{
            width: 5,
            height: 5,
            border: `0.75 solid ${l === 0 ? RULE : tone}`,
            backgroundColor: n <= l ? tone : "#ffffff",
          }}
        />
      ))}
    </View>
  );
}

function Rating({ score, width }: { score: number | null; width: string | number }) {
  const off = level(score) === 1;
  return (
    <View style={{ width, flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 6 }}>
      <Meter score={score} />
      <Text style={{ color: toneFor(score), fontFamily: off ? "DigestSans-Bold" : "DigestSans" }}>
        {ratingFor(score).label}
      </Text>
    </View>
  );
}

/** Score bar on a 0-100 track with a tick at the "meets expectation" mark. */
function Bar({ score, width }: { score: number | null; width: string | number }) {
  const pct = score == null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <View style={{ width, paddingRight: 10 }}>
      <View style={{ height: 6, backgroundColor: TRACK, position: "relative" }}>
        <View style={{ position: "absolute", left: 0, top: 0, height: 6, width: `${pct}%`, backgroundColor: toneFor(score) }} />
        <View style={{ position: "absolute", left: `${MEETS}%`, top: -2.5, width: 1, height: 11, backgroundColor: INK }} />
      </View>
    </View>
  );
}

/** Filled disc with a tick when the Super Admin has approved the figure; an open ring when not. */
function VerifiedMark({ verified, size = 7.5 }: { verified: boolean; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12">
      {verified ? (
        <>
          <Circle cx={6} cy={6} r={6} fill={INK} />
          <Path d="M3.3 6.3 L5.2 8.1 L8.8 4.2" stroke="#ffffff" strokeWidth={1.5} fill="none" />
        </>
      ) : (
        <Circle cx={6} cy={6} r={5.2} stroke={RULE} strokeWidth={1.2} fill="none" />
      )}
    </Svg>
  );
}

function SectionHead({ title, note }: { title: string; note?: string }) {
  return (
    <View style={s.h2Row} minPresenceAhead={60}>
      <Text style={s.h2}>{title}</Text>
      {note ? <Text style={s.h2Note}>{note}</Text> : null}
    </View>
  );
}

function PageTitle({ kicker, headline }: { kicker: string; headline: string }) {
  return (
    <View>
      <Text style={s.kicker}>{kicker}</Text>
      <Text style={s.headline}>{headline}</Text>
    </View>
  );
}

function RatingKey() {
  const items: Array<{ score: number; text: string }> = [
    { score: 100, text: "Excellent, 95+" },
    { score: 80, text: `Meets expectation, ${MEETS}+` },
    { score: 60, text: "Close, 50+" },
    { score: 10, text: "Off track, below 50" },
  ];
  return (
    <View
      style={{ marginTop: 18, flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 7, borderTop: `0.75 solid ${RULE}`, borderBottom: `0.75 solid ${RULE}` }}
      wrap={false}
    >
      <Text style={s.label}>Rating key</Text>
      {items.map((item) => (
        <View key={item.text} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Meter score={item.score} />
          <Text style={{ fontSize: 8, color: toneFor(item.score), fontFamily: item.score < 50 ? "DigestSans-Bold" : "DigestSans" }}>
            {item.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

function IndicatorTable({ items, second }: { items: IndicatorComputed[]; second: "sector" | "domain" }) {
  const noted = items.filter((i) => i.latest && i.latest.source !== "entered");
  return (
    <View>
      <View style={s.headRow}>
        <Text style={[s.headCell, { width: "40%", paddingLeft: 12 }]}>Indicator</Text>
        <Text style={[s.headCell, { width: "12%", textAlign: "right" }]}>Abia</Text>
        <Text style={[s.headCell, { width: "12%", textAlign: "right" }]}>Nigeria</Text>
        <Text style={[s.headCell, { width: "12%", textAlign: "right", paddingRight: 10 }]}>Target</Text>
        <Text style={[s.headCell, { width: "16%" }]} />
        <Text style={[s.headCell, { width: "8%", textAlign: "right" }]}>Score</Text>
      </View>
      {items.map((i) => (
        <View key={i.indicator.id} style={s.row} wrap={false}>
          <View style={{ width: "40%", paddingRight: 8, flexDirection: "row" }}>
            <View style={{ width: 12, paddingTop: 1.5 }}>
              {i.latest ? <VerifiedMark verified={Boolean(i.latest.verified)} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.bold}>{i.indicator.name}</Text>
              <Text style={s.sub}>
                {[second === "sector" ? i.sector.name : i.domain.name, i.latest?.period.label].filter(Boolean).join(" · ")}
              </Text>
            </View>
          </View>
          <Text style={[s.bold, { width: "12%", textAlign: "right" }]}>{valueText(i)}</Text>
          <Text style={{ width: "12%", textAlign: "right", color: MUTED }}>
            {fmtValue(i.latest?.nigeria ?? null, i.indicator.unit)}
          </Text>
          <Text style={{ width: "12%", textAlign: "right", color: MUTED, paddingRight: 10 }}>
            {/* A period's own target wins; otherwise the indicator's standing target. */}
            {fmtValue(i.latest?.target ?? i.indicator.target_value ?? null, i.indicator.unit)}
          </Text>
          <Bar score={i.score} width="16%" />
          <Text style={[s.bold, { width: "8%", textAlign: "right", color: toneFor(i.score) }]}>
            {scoreText(i.score, 0)}
          </Text>
        </View>
      ))}
      {items.length === 0 ? (
        <Text style={{ paddingVertical: 6, color: FAINT }}>No indicators reported yet.</Text>
      ) : (
        <View style={{ marginTop: 5, flexDirection: "row", alignItems: "center", gap: 4 }} wrap={false}>
          <VerifiedMark verified size={6.5} />
          <Text style={{ fontSize: 7.5, color: FAINT, marginRight: 8 }}>Verified: approved after review</Text>
          <VerifiedMark verified={false} size={6.5} />
          <Text style={{ fontSize: 7.5, color: FAINT }}>Not yet verified</Text>
        </View>
      )}
      {noted.map((i) => (
        <Text key={i.indicator.id} style={{ marginTop: 3, fontSize: 7.5, lineHeight: 1.35, color: FAINT }}>
          {i.latest?.source === "override" ? "†" : "*"} {i.indicator.name} ({i.latest?.period.label}):{" "}
          {describeSource(i.latest!)}
          {i.latest?.source === "override" && i.latest.rollup
            ? `. Roll-up without override: ${fmtValue(i.latest.rollup.value, i.indicator.unit)}.`
            : ""}
        </Text>
      ))}
    </View>
  );
}

/* ------------------------------ document ------------------------------ */

export function WeeklyDigestReport({ c }: { c: Computed }) {
  const digestSectors = c.data.sectors.filter((sec) =>
    c.data.thematicAreas.some((t) => t.sector_id === sec.id && isSectorDashboardThematic(t))
  );
  const digestThematicIds = new Set(c.data.thematicAreas.filter(isSectorDashboardThematic).map((t) => t.id));

  const attention = [...c.indicators]
    .filter((i) => i.reportsAtState)
    .filter((i) => digestThematicIds.has(i.thematicArea.id))
    .filter((i) => i.score != null)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .slice(0, 8);
  const lgas = c.lgaScores.filter((l) => l.score != null);
  const half = Math.ceil(lgas.length / 2);
  const lgaColumns = [lgas.slice(0, half), lgas.slice(half)];

  const { label: week, issued } = digestWeek();
  const stateIndicators = c.indicators.filter((i) => i.reportsAtState).length;
  const scoredIndicators = c.indicators.filter((i) => i.reportsAtState && i.score != null).length;
  const sectorPairs = c.data.sectors.map((sec) => ({
    sector: sec,
    pair: c.sectorScores.get(sec.id) ?? { score: null, prevScore: null },
  }));
  const scoredSectors = sectorPairs.filter((p) => p.pair.score != null);
  const meeting = scoredSectors.filter((p) => (p.pair.score ?? 0) >= MEETS).length;
  const stateDelta = deltaText(c.stateScore);

  const kpis: Array<{ value: string; note: string }> = [
    { value: scoreText(c.stateScore.score), note: "State Performance Index, of 100" },
    {
      value: stateDelta,
      note: delta(c.stateScore) == null ? "no previous period to compare with" : "points against the previous period",
    },
    { value: `${meeting} of ${scoredSectors.length}`, note: `scored sectors at ${MEETS} or above` },
    { value: `${scoredIndicators} of ${stateIndicators}`, note: "state indicators scored against target" },
  ];

  return (
    <Document title={`${DIGEST_NAME} — ${week}`} author="Government of Abia State">
      {/* Cover */}
      <Page size="A4" style={{ fontFamily: "DigestSans", color: INK, fontSize: 9 }}>
        <View style={{ height: 8, backgroundColor: ABIA_RED }} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 42, paddingHorizontal: 48 }}>
          <Seal size={54} />
          <View>
            <Text style={{ fontFamily: "DigestSans-Bold", fontSize: 9, letterSpacing: 1.6, textTransform: "uppercase" }}>
              The Government of Abia State
            </Text>
            <Text style={{ marginTop: 4, fontSize: 9, color: MUTED }}>Executive Dashboard</Text>
          </View>
        </View>

        <View style={{ paddingTop: 118, paddingHorizontal: 48 }}>
          <Text style={{ fontFamily: "DigestSans-Bold", fontSize: 10, letterSpacing: 2.2, textTransform: "uppercase", color: ABIA_RED }}>
            Weekly performance digest
          </Text>
          <Text style={{ marginTop: 16, fontFamily: "DigestSerif-Bold", fontSize: 60, lineHeight: 1, color: INK }}>
            Abia Scorecard
          </Text>
          <Text style={{ fontFamily: "DigestSerif-Bold", fontSize: 60, lineHeight: 1, color: INK }}>Digest</Text>
          <View style={{ marginTop: 30, width: 66, height: 3, backgroundColor: INK }} />
          <Text style={{ marginTop: 18, width: 390, fontFamily: "DigestSerif", fontSize: 16, lineHeight: 1.4, color: BODY }}>
            How Abia State is performing against its targets this week, sector by sector and local government by
            local government.
          </Text>
        </View>

        <View style={{ position: "absolute", left: 48, right: 48, bottom: 40 }}>
          <View style={{ flexDirection: "row", borderTop: `1.1 solid ${INK}`, paddingTop: 16 }}>
            {[
              { label: "Week of", value: week, note: "" },
              {
                label: "State Performance Index",
                value: scoreText(c.stateScore.score),
                note: c.stateScore.score == null ? "" : "of 100",
              },
              {
                label: "In this issue",
                value: `${plural(digestSectors.length, "sector")} · ${plural(lgas.length, "LGA")}`,
                note: "",
              },
            ].map((item) => (
              <View key={item.label} style={{ width: "33.33%", paddingRight: 12 }}>
                <Text style={s.label}>{item.label}</Text>
                <Text style={{ marginTop: 6, fontFamily: "DigestSerif-Bold", fontSize: 16 }}>
                  {item.value}
                  {item.note ? <Text style={{ fontFamily: "DigestSans", fontSize: 9, color: MUTED }}> {item.note}</Text> : null}
                </Text>
              </View>
            ))}
          </View>
          <View style={{ marginTop: 22, flexDirection: "row", justifyContent: "space-between", fontSize: 9, color: FAINT }}>
            <Text>dashboard.abiaworkspace.com</Text>
            <Text>Issued every Monday</Text>
          </View>
        </View>
      </Page>

      {/* State overview */}
      <Page size="A4" style={s.page}>
        <RunningHead week={week} />
        <PageTitle kicker="01 · State overview" headline={stateHeadline(c)} />

        <View style={{ marginTop: 16, flexDirection: "row", borderTop: `0.75 solid ${RULE}`, borderBottom: `0.75 solid ${RULE}` }}>
          {kpis.map((k, n) => (
            <View
              key={k.note}
              style={{
                width: "25%",
                paddingVertical: 11,
                paddingLeft: n === 0 ? 0 : 11,
                paddingRight: 8,
                borderLeft: n === 0 ? undefined : `0.75 solid ${RULE}`,
              }}
            >
              <Text style={s.kpiValue}>{k.value}</Text>
              <Text style={s.kpiNote}>{k.note}</Text>
            </View>
          ))}
        </View>

        <View style={s.section}>
          <SectionHead title="Sector performance" note={`Score of 100 · the tick marks ${MEETS}, the level that meets expectation`} />
          <View style={s.headRow}>
            <Text style={[s.headCell, { width: "25%" }]}>Sector</Text>
            <Text style={[s.headCell, { width: "9%", textAlign: "right", paddingRight: 10 }]}>Score</Text>
            <Text style={[s.headCell, { width: "28%" }]} />
            <Text style={[s.headCell, { width: "27%" }]}>Rating</Text>
            <Text style={[s.headCell, { width: "11%", textAlign: "right" }]}>Change</Text>
          </View>
          {sectorPairs.map(({ sector, pair }) => (
            <View key={sector.id} style={s.row} wrap={false}>
              <Text style={[s.bold, { width: "25%", paddingRight: 6 }]}>{sector.name}</Text>
              <Text style={[s.bold, { width: "9%", textAlign: "right", paddingRight: 10, color: toneFor(pair.score) }]}>
                {scoreText(pair.score)}
              </Text>
              <Bar score={pair.score} width="28%" />
              <Rating score={pair.score} width="27%" />
              <Text style={{ width: "11%", textAlign: "right", color: BODY }}>{deltaText(pair)}</Text>
            </View>
          ))}
        </View>

        <View style={s.section}>
          <SectionHead title="Local government ranking" note="Composite score of 100, best first" />
          <View style={{ flexDirection: "row", gap: 24, borderTop: `1.1 solid ${INK}` }}>
            {lgaColumns.map((column, col) => (
              <View key={col} style={{ flex: 1 }}>
                {column.map((l, n) => (
                  <View key={l.lga.id} style={[s.row, { paddingVertical: 4.5 }]} wrap={false}>
                    <Text style={{ width: 18, color: FAINT }}>{col * half + n + 1}</Text>
                    <Text style={[s.bold, { flex: 1, paddingRight: 4 }]}>{l.lga.name}</Text>
                    <Text style={{ width: 70, fontSize: 8, color: MUTED }}>{l.lga.zone}</Text>
                    <Text style={[s.bold, { width: 28, textAlign: "right", color: toneFor(l.score) }]}>
                      {scoreText(l.score)}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
          {lgas.length === 0 ? <Text style={{ paddingVertical: 6, color: FAINT }}>No LGA scores reported yet.</Text> : null}
        </View>

        <RatingKey />
        <Footer issued={issued} />
      </Page>

      {/* Its own page: a forced break inside the overview left a blank page when the overview filled its sheet. */}
      <Page size="A4" style={s.page}>
        <RunningHead week={week} />
        <SectionHead title="Indicators requiring attention" note="The lowest-scoring Sector Dashboard indicators statewide" />
        <IndicatorTable items={attention} second="sector" />
        <Footer issued={issued} />
      </Page>

      {/* One section per sector */}
      {digestSectors.map((sector, index) => {
        const pair = c.sectorScores.get(sector.id) ?? { score: null, prevScore: null };
        const thematics = c.data.thematicAreas.filter(
          (t) => t.sector_id === sector.id && isSectorDashboardThematic(t)
        );
        const mdas = c.mdaScores.filter((m) => m.sector.id === sector.id);
        const indicators = c.indicators.filter(
          (i) => i.sector.id === sector.id && i.reportsAtState && digestThematicIds.has(i.thematicArea.id)
        );
        const score = sectorDashboardScore(c, thematics) ?? pair.score;
        const points = standouts(indicators);
        const change = deltaText(pair);

        return (
          <Page key={sector.id} size="A4" style={s.page}>
            <RunningHead week={week} />
            <PageTitle
              kicker={`${String(index + 2).padStart(2, "0")} · ${sector.name}`}
              headline={sectorHeadline(sector.name, score, indicators)}
            />

            <View style={{ marginTop: 16, flexDirection: "row", paddingVertical: 12, borderTop: `0.75 solid ${RULE}`, borderBottom: `0.75 solid ${RULE}` }}>
              <View style={{ width: 138, paddingRight: 14, borderRight: `0.75 solid ${RULE}` }}>
                <Text style={s.label}>Sector Dashboard score</Text>
                <Text style={{ marginTop: 6, fontFamily: "DigestSerif-Bold", fontSize: 38, lineHeight: 1, color: INK }}>
                  {scoreText(score)}
                </Text>
                <View style={{ marginTop: 6 }}>
                  <Rating score={score} width="100%" />
                </View>
                <Text style={{ marginTop: 5, fontSize: 8, color: MUTED }}>
                  {delta(pair) == null
                    ? "No previous period to compare with"
                    : change === "steady"
                      ? "Steady against the previous period"
                      : `${change} pts against the previous period`}
                </Text>
              </View>
              <View style={{ flex: 1, paddingLeft: 18 }}>
                <Text style={s.label}>What stands out</Text>
                {points.length === 0 ? (
                  <Text style={{ marginTop: 7, color: FAINT }}>No scored indicators yet.</Text>
                ) : (
                  points.map((point, n) => (
                    <View key={n} style={{ marginTop: 7, flexDirection: "row" }}>
                      <Text style={{ width: 14, fontFamily: "DigestSerif-Bold", fontSize: 10, color: ABIA_RED }}>{n + 1}</Text>
                      <Text style={{ flex: 1, fontSize: 9.5, lineHeight: 1.4, color: BODY }}>{point}</Text>
                    </View>
                  ))
                )}
              </View>
            </View>

            <View style={s.section}>
              <SectionHead title="Ministries, departments and agencies" note="Score of 100" />
              <View style={s.headRow}>
                <Text style={[s.headCell, { width: "50%" }]}>MDA</Text>
                <Text style={[s.headCell, { width: "12%", textAlign: "right", paddingRight: 12 }]}>Facilities</Text>
                <Text style={[s.headCell, { width: "28%" }]}>Rating</Text>
                <Text style={[s.headCell, { width: "10%", textAlign: "right" }]}>Score</Text>
              </View>
              {mdas.map((m) => (
                <View key={m.mda.id} style={s.row} wrap={false}>
                  <View style={{ width: "50%", paddingRight: 8 }}>
                    <Text style={s.bold}>{m.mda.name}</Text>
                    {m.mda.abbreviation ? <Text style={s.sub}>{m.mda.abbreviation}</Text> : null}
                  </View>
                  <Text style={{ width: "12%", textAlign: "right", paddingRight: 12, color: MUTED }}>
                    {m.entityCount}
                  </Text>
                  <Rating score={m.score} width="28%" />
                  <Text style={[s.bold, { width: "10%", textAlign: "right", color: toneFor(m.score) }]}>
                    {scoreText(m.score)}
                  </Text>
                </View>
              ))}
              {mdas.length === 0 ? <Text style={{ paddingVertical: 6, color: FAINT }}>No MDAs in this sector yet.</Text> : null}
            </View>
            {thematics.map((ta) => {
              const taScore = c.thematicScores.get(ta.id)?.score ?? null;
              return (
                <View key={ta.id} style={s.section}>
                  <SectionHead
                    title={ta.name}
                    note={`${scoreText(taScore)} of 100 · ${ratingFor(taScore).label} · the tick marks ${MEETS}`}
                  />
                  <IndicatorTable items={indicators.filter((i) => i.thematicArea.id === ta.id)} second="domain" />
                </View>
              );
            })}

            <Footer issued={issued} />
          </Page>
        );
      })}
    </Document>
  );
}
