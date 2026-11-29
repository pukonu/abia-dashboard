import type { DashboardData, Domain, Indicator, Mda } from "./types";

/** Agencies default to active when the flag is missing (before migration 27). */
export function isMdaActive(mda: Pick<Mda, "is_active"> | null | undefined): boolean {
  return mda?.is_active !== false;
}

/**
 * The snapshot without disabled agencies: the agency itself, the indicators
 * it is responsible for, its facilities, and every result and approval
 * recorded against those. A domain left with no indicators only because its
 * agency is disabled goes too, so no empty heading is shown. Nothing is
 * changed in the database, and Manage keeps reading the full snapshot.
 */
export function withoutInactiveAgencies(data: DashboardData): DashboardData {
  const inactive = new Set(data.mdas.filter((m) => !isMdaActive(m)).map((m) => m.id));
  if (inactive.size === 0) return data;

  const dropped = data.indicators.filter((i) => i.responsible_mda_id != null && inactive.has(i.responsible_mda_id));
  const indicators = data.indicators.filter((i) => !(i.responsible_mda_id != null && inactive.has(i.responsible_mda_id)));
  const indicatorIds = new Set(indicators.map((i) => i.id));
  const remainingDomains = new Set(indicators.map((i) => i.domain_id));
  const emptiedDomains = new Set(dropped.map((i) => i.domain_id).filter((id) => !remainingDomains.has(id)));
  const entities = data.entities.filter((e) => !inactive.has(e.mda_id));
  const entityIds = new Set(entities.map((e) => e.id));

  return {
    ...data,
    mdas: data.mdas.filter((m) => isMdaActive(m)),
    domains: data.domains.filter((d) => !emptiedDomains.has(d.id)),
    indicators,
    entities,
    results: data.results.filter(
      (r) => indicatorIds.has(r.indicator_id) && (r.entity_id == null || entityIds.has(r.entity_id))
    ),
    verifications: (data.verifications ?? []).filter((v) => indicatorIds.has(v.indicator_id)),
  };
}

/** Domains default to published when the flag is missing (legacy rows). */
export function isDomainPublished(domain: Pick<Domain, "is_published"> | null | undefined): boolean {
  return domain?.is_published !== false;
}

/** Indicators default to published when the flag is missing (legacy rows). */
export function isIndicatorPublished(
  indicator: Pick<Indicator, "is_published"> | null | undefined
): boolean {
  return indicator?.is_published !== false;
}

/**
 * Public visibility: indicator must be published AND its domain must be published.
 * Unpublishing a domain cascades to all indicators underneath without DB updates.
 */
export function isIndicatorPublic(
  indicator: Pick<Indicator, "domain_id" | "is_published">,
  domainById: Map<string, Pick<Domain, "is_published">>
): boolean {
  if (!isIndicatorPublished(indicator)) return false;
  return isDomainPublished(domainById.get(indicator.domain_id));
}
