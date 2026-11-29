import Link from "next/link";
import { notFound } from "next/navigation";
import CustomDashboards from "@/components/dashboard/CustomDashboards";
import { PresentationDeck } from "@/components/entity-presentation";
import { IndicatorResultLine } from "@/components/indicator-result-line";
import FeaturedIndicators from "@/components/FeaturedIndicators";
import SectorDashboardPanel from "@/components/SectorDashboardPanel";
import { ScoreBadge, ScoreBar } from "@/components/score";
import SectorIcon from "@/components/SectorIcon";
import { ActionLink, Crumbs, EmptyState, PageHeader, SectionTitle } from "@/components/ui";
import { dashboardsFor } from "@/lib/dashboards";
import { loadDashboardData } from "@/lib/datasource";
import { buildSectorSlides } from "@/lib/presentation-slides";
import { sectorDashboardThematic } from "@/lib/sector-dashboard";
import { computeDashboard } from "@/lib/scoring";
import { canEnterResults, canManageFramework, getManageAccess } from "@/lib/manage-access";
import { isFacilityCollected, reportsAtState } from "@/lib/indicator-collection";

const FREQ_LABEL: Record<string, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

export default async function SectorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ thematic?: string; lga?: string }>;
}) {
  const { slug } = await params;
  const { thematic: thematicParam, lga: lgaParam } = await searchParams;
  const data = await loadDashboardData();
  const sector = data.sectors.find((s) => s.slug === slug);
  if (!sector) notFound();

  const c = computeDashboard(data);
  const lgaContext = lgaParam ? (data.lgas.find((candidate) => candidate.id === lgaParam) ?? null) : null;
  const thematics = data.thematicAreas
    .filter((t) => t.sector_id === sector.id)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  const domainsByThematic = new Map(
    thematics.map((ta) => [ta.id, data.domains.filter((d) => d.thematic_area_id === ta.id)])
  );
  const thematicGroups = [
    {
      id: "state",
      title: "Statewide Thematic Areas",
      hint: "State-level indicators and policy outcomes",
      items: thematics.filter((ta) =>
        (domainsByThematic.get(ta.id) ?? []).every((dom) =>
          data.indicators
            .filter((indicator) => indicator.domain_id === dom.id)
            .every((indicator) => reportsAtState(indicator))
        )
      ),
    },
    {
      id: "entity",
      title: "Entity-Specific Frameworks",
      hint: "Facility and service-delivery indicators that roll up from entities",
      items: thematics.filter((ta) =>
        (domainsByThematic.get(ta.id) ?? []).some((dom) =>
          data.indicators.some(
            (indicator) => indicator.domain_id === dom.id && isFacilityCollected(indicator)
          )
        )
      ),
    },
  ].filter((group) => group.items.length > 0);
  const thematicCards = thematicGroups.flatMap((group) =>
    group.items.map((ta) => {
      const domains = domainsByThematic.get(ta.id) ?? [];
      return {
        group,
        thematicArea: ta,
        domains,
        score: c.thematicScores.get(ta.id)?.score ?? null,
        indicatorCount: domains.reduce(
          (sum, domain) =>
            sum +
            c.indicators.filter((i) => i.domain.id === domain.id && i.reportsAtState).length,
          0
        ),
      };
    })
  );
  const selectedThematic =
    thematicCards.find(({ thematicArea }) => thematicArea.id === thematicParam) ?? null;
  const lgaQuery = lgaContext ? `&lga=${lgaContext.id}` : "";
  const sectorScopeLabel = lgaContext ? `${sector.name} in ${lgaContext.name}` : sector.name;

  // Sector pages show Sector Dashboard latest+trends when configured,
  // plus any published custom dashboards from the builder.
  const hasSectorDashboards = dashboardsFor(data, "sector", sector.id).length > 0;
  const hasSectorDashboardTheme = sectorDashboardThematic(data.thematicAreas, sector.id) != null;
  const liveEmpty = !hasSectorDashboards && !hasSectorDashboardTheme && !lgaContext;
  const effectiveThematic = liveEmpty ? null : selectedThematic;
  // Inline editing follows the Manage roles; the server actions re-check each save.
  const access = await getManageAccess();
  const canEnter = Boolean(access && canEnterResults(access));
  const canEditIndicators = canEnter && !lgaContext;
  const presentationSlides = buildSectorSlides(data, c, sector);

  return (
    <>
      <Crumbs
        items={[
          { href: "/sectors", label: "Sectors" },
          ...(lgaContext ? [{ href: `/lgas/${lgaContext.id}`, label: lgaContext.name }] : []),
          { label: sector.name },
        ]}
      />
      <PageHeader
        eyebrow={lgaContext ? `Sector · ${lgaContext.name} LGA` : "Sector"}
        title={
          <span className="inline-flex items-center gap-3">
            <SectorIcon slug={sector.slug} name={sector.name} className="h-12 w-12" />
            <span>{sectorScopeLabel}</span>
          </span>
        }
        subtitle={
          lgaContext
            ? `${sector.description} This view is filtered to measured entities and roll-ups inside ${lgaContext.name}.`
            : sector.description
        }
        actions={
          lgaContext ? (
            <Link
              href={`/sectors/${sector.slug}`}
              className="rounded-md border border-zinc-300 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50"
            >
              Clear LGA filter
            </Link>
          ) : liveEmpty ? (
            <ActionLink href="/manage/sector-dashboard" primary>
              Enter Sector Dashboard data
            </ActionLink>
          ) : (
            <>
              <PresentationDeck slides={presentationSlides} />
              <ActionLink href={`/api/reports/sector/${sector.slug}`} primary>
                Sector report (PDF)
              </ActionLink>
            </>
          )
        }
      />

      {liveEmpty && (
        <EmptyState>
          <p className="text-base font-medium text-zinc-800">No Sector Dashboard for {sector.name} yet</p>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-zinc-500">
            Mark a thematic area as Sector Dashboard and enter period-based readings, or build a custom
            dashboard in the builder.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <ActionLink href="/manage/sector-dashboard" primary>
              Enter Sector Dashboard data
            </ActionLink>
            <ActionLink href="/manage/dashboards">Dashboard builder</ActionLink>
          </div>
        </EmptyState>
      )}

      {!liveEmpty && (
        <FeaturedIndicators data={data} c={c} sector={sector} lga={lgaContext} canEdit={Boolean(access && canManageFramework(access))} />
      )}

      {!lgaContext && hasSectorDashboardTheme && (
        <SectorDashboardPanel data={data} c={c} sector={sector} canEdit={canEditIndicators} />
      )}

      {/* Custom dashboards built in the manage console (live source of truth) */}
      {!liveEmpty && !effectiveThematic && hasSectorDashboards && (
        <CustomDashboards c={c} scope="sector" targetId={sector.id} canEdit={canEditIndicators} />
      )}

      {/* Thematic areas → domains → indicators, once the sector has dashboards */}
      {hasSectorDashboards &&
        (!effectiveThematic ? (
          thematicGroups.map((group) => (
            <section key={group.id}>
              <SectionTitle hint={group.hint}>{group.title}</SectionTitle>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {group.items.map((ta) => {
                  const domains = domainsByThematic.get(ta.id) ?? [];
                  const score = c.thematicScores.get(ta.id)?.score ?? null;
                  const indicatorCount = domains.reduce(
                    (sum, domain) =>
                      sum +
                      c.indicators.filter(
                        (i) => i.domain.id === domain.id && i.reportsAtState
                      ).length,
                    0
                  );
                  return (
                    <Link
                      key={ta.id}
                      href={`/sectors/${sector.slug}?thematic=${ta.id}${lgaQuery}`}
                      className="card card-pad group transition-shadow hover:shadow-md"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">
                            {group.title.replace(" Thematic Areas", "").replace(" Frameworks", "")}
                          </div>
                          <h3 className="mt-1 text-base font-semibold text-zinc-900 group-hover:text-abia-dark">
                            {ta.name}
                          </h3>
                        </div>
                        <ScoreBadge score={score} />
                      </div>
                      <p className="mt-2 line-clamp-2 text-sm text-zinc-500">{ta.description}</p>
                      <div className="mt-4 flex items-center justify-between text-xs text-zinc-400">
                        <span>
                          {domains.length} domain{domains.length === 1 ? "" : "s"}
                        </span>
                        <span>
                          {indicatorCount} indicator{indicatorCount === 1 ? "" : "s"}
                        </span>
                        <span>{ta.frequency}</span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))
        ) : (
          <section>
            <SectionTitle
              hint={`${effectiveThematic.group.title} · ${FREQ_LABEL[effectiveThematic.thematicArea.frequency]} reporting`}
            >
              {effectiveThematic.thematicArea.name}
            </SectionTitle>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-3xl text-sm text-zinc-500">{effectiveThematic.thematicArea.description}</p>
              <div className="flex items-center gap-3">
                <ScoreBadge score={effectiveThematic.score} showLabel />
                <Link
                  href={lgaContext ? `/sectors/${sector.slug}?lga=${lgaContext.id}` : `/sectors/${sector.slug}`}
                  className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50"
                >
                  Back to thematic areas
                </Link>
              </div>
            </div>
            <div className="card overflow-hidden">
              {effectiveThematic.domains.map((dom) => {
                const domPair = c.domainScores.get(dom.id) ?? { score: null, prevScore: null };
                const domIndicators = c.indicators.filter(
                  (i) => i.domain.id === dom.id && i.reportsAtState
                );
                return (
                  <div key={dom.id} className="border-b border-zinc-100 last:border-b-0">
                    <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3 sm:px-5">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                        {dom.name}
                      </h3>
                      <div className="w-28">
                        <ScoreBar score={domPair.score} />
                      </div>
                    </div>
                    {domIndicators.map((i) => (
                      <Link
                        key={i.indicator.id}
                        href={`/indicators/${i.indicator.id}`}
                        className="flex items-start justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-zinc-50 sm:px-5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-zinc-800">{i.indicator.name}</div>
                          <IndicatorResultLine
                            result={i.latest?.abia ?? null}
                            source={i.latest}
                            nigeria={i.latest?.nigeria ?? i.domain.benchmark_nigeria ?? null}
                            target={i.domain.benchmark_target ?? i.latest?.target ?? i.indicator.target_value}
                            unit={i.indicator.unit}
                            targetSource={i.indicator.target_source}
                          />
                        </div>
                        <ScoreBadge score={i.score} />
                      </Link>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
    </>
  );
}
