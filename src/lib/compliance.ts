/**
 * Agency compliance: each agency (MDA) is Not complied, In progress or
 * Verified. A Super Admin sets it in Manage → Agency compliance, and the
 * weekly digest email shows it to the Governor. Verified is set only after an
 * agency has complied; nothing moves on its own.
 */
import type { Mda, Sector } from "./types";

export const COMPLIANCE_STATUSES = ["not_complied", "in_progress", "verified"] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const COMPLIANCE_LABEL: Record<ComplianceStatus, string> = {
  not_complied: "Not complied",
  in_progress: "In progress",
  verified: "Verified",
};

export function isComplianceStatus(value: unknown): value is ComplianceStatus {
  return typeof value === "string" && (COMPLIANCE_STATUSES as readonly string[]).includes(value);
}

/** An agency's stage; anything missing or unknown counts as Not complied. */
export function complianceOf(mda: Pick<Mda, "compliance_status">): ComplianceStatus {
  return isComplianceStatus(mda.compliance_status) ? mda.compliance_status : "not_complied";
}

export type ComplianceGroup = {
  status: ComplianceStatus;
  label: string;
  agencies: Array<{ mda: Mda; sector: Sector | null }>;
};

/**
 * Agencies grouped by stage, Verified first, each group ordered by sector then
 * name. Pass only the agencies that should be reported (active ones).
 */
export function complianceGroups(mdas: Mda[], sectors: Sector[]): ComplianceGroup[] {
  const sectorById = new Map(sectors.map((s) => [s.id, s]));
  const order: ComplianceStatus[] = ["verified", "in_progress", "not_complied"];
  return order.map((status) => ({
    status,
    label: COMPLIANCE_LABEL[status],
    agencies: mdas
      .filter((m) => complianceOf(m) === status)
      .map((mda) => ({ mda, sector: sectorById.get(mda.sector_id) ?? null }))
      .sort(
        (a, b) =>
          (a.sector?.sort_order ?? 999) - (b.sector?.sort_order ?? 999) || a.mda.name.localeCompare(b.mda.name)
      ),
  }));
}
