import type { DashboardData } from "./types";
import {
  collectedAt,
  COLLECTED_AT_OPTIONS,
  COUNT_OPERATOR_OPTIONS,
  rollupMethod,
  rollupMethodLabel,
  ROLLUP_METHOD_OPTIONS,
} from "./indicator-collection";
import { formatScoreOptionsText } from "./indicator-input";

/**
 * `gps` is the facility position widget (latitude + longitude + GPS capture).
 * `facility` is the facility type picker plus that type's properties.
 * `options` is a textarea of choices, one per line, saved as a JSON array.
 */
export type FieldType = "text" | "number" | "textarea" | "select" | "checkbox" | "gps" | "facility" | "options";

export interface FieldSpec {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  /** for selects: fixed options or a reference to another dataset */
  options?: Array<{ value: string; label: string }>;
  optionsFrom?: "sectors" | "lgas" | "mdas" | "thematic_areas" | "domains" | "facility_types";
  /** checkbox only — used when creating a new record with no defaultValue */
  defaultChecked?: boolean;
  /** text only — common values offered as suggestions; any other text is still accepted */
  suggestions?: string[];
}


/** A related dataset shown as a tab on a record's detail page. */
export interface ChildSpec {
  /** slug of the child dataset */
  slug: string;
  /** column on the child that references the parent record's id */
  foreignKey: string;
}

export interface DatasetSpec {
  slug: string;
  table: string;
  label: string;
  labelSingular: string;
  description: string;
  /** section of the manage hub this dataset belongs to */
  group: "structure" | "framework";
  /** DashboardData collection holding this dataset's records */
  collection:
    | "sectors"
    | "lgas"
    | "mdas"
    | "entities"
    | "facilityTypes"
    | "facilityProperties"
    | "thematicAreas"
    | "domains"
    | "indicators"
    | "timePeriods";
  fields: FieldSpec[];
  /** builds the list rows shown under the form */
  list: (data: DashboardData) => Array<{ id: string; title: string; subtitle: string }>;
  /** related datasets managed from this record's detail page */
  children?: ChildSpec[];
  /** field edited inline on the detail overview (defaults to "name") */
  primaryField?: string;
}

/** Primary display/edit field for a dataset record. */
export function primaryField(spec: DatasetSpec): string {
  return spec.primaryField ?? "name";
}

/** Non-primary fields shown on the settings tab / overview detail grid. */
export function secondaryFields(spec: DatasetSpec): FieldSpec[] {
  const primary = primaryField(spec);
  return spec.fields.filter((f) => f.name !== primary);
}

const PROPERTY_KIND_OPTIONS = [
  { value: "choice", label: "Choice" },
  { value: "number", label: "Number" },
  { value: "yes_no", label: "Yes / No" },
  { value: "text", label: "Text" },
];

const FREQUENCY_OPTIONS = ["daily", "weekly", "monthly", "quarterly", "yearly"].map((f) => ({
  value: f,
  label: f[0].toUpperCase() + f.slice(1),
}));

const DIRECTION_OPTIONS = [
  { value: "higher_is_better", label: "Higher is better" },
  { value: "lower_is_better", label: "Lower is better" },
];

const INDICATOR_VALUE_TYPE_OPTIONS = [
  { value: "score", label: "Score (choose from options)" },
  { value: "percentage", label: "Percentage" },
  { value: "number", label: "Number" },
];

export const DATASETS: DatasetSpec[] = [
  {
    slug: "sectors",
    table: "sectors",
    label: "Sectors",
    labelSingular: "Sector",
    description: "Top-level areas being measured — Health, Education, Security…",
    group: "structure",
    collection: "sectors",
    children: [
      { slug: "mdas", foreignKey: "sector_id" },
      { slug: "thematic-areas", foreignKey: "sector_id" },
    ],
    fields: [
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Health" },
      { name: "slug", label: "Slug", type: "text", required: true, placeholder: "e.g. health", help: "Lowercase identifier used in URLs" },
      { name: "description", label: "Description", type: "textarea" },
      { name: "color", label: "Accent color (hex)", type: "text", placeholder: "#14683c" },
      { name: "sort_order", label: "Sort order", type: "number", placeholder: "0" },
    ],
    list: (d) => d.sectors.map((s) => ({ id: s.id, title: s.name, subtitle: s.slug })),
  },
  {
    slug: "lgas",
    table: "lgas",
    label: "LGAs",
    labelSingular: "LGA",
    description: "The 17 Local Government Areas of Abia State.",
    group: "structure",
    collection: "lgas",
    children: [{ slug: "entities", foreignKey: "lga_id" }],
    fields: [
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Aba South" },
      {
        name: "zone",
        label: "Senatorial zone",
        type: "select",
        options: ["Abia North", "Abia Central", "Abia South"].map((z) => ({ value: z, label: z })),
      },
      { name: "population", label: "Population (approx.)", type: "number" },
    ],
    list: (d) => d.lgas.map((l) => ({ id: l.id, title: l.name, subtitle: `${l.zone} · pop. ${l.population?.toLocaleString() ?? "—"}` })),
  },
  {
    slug: "mdas",
    table: "mdas",
    label: "MDAs",
    labelSingular: "MDA",
    description: "Ministries, Departments & Agencies, each under a sector.",
    group: "structure",
    collection: "mdas",
    children: [{ slug: "entities", foreignKey: "mda_id" }],
    fields: [
      { name: "sector_id", label: "Sector", type: "select", required: true, optionsFrom: "sectors" },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Ministry of Health" },
      { name: "abbreviation", label: "Abbreviation", type: "text", placeholder: "e.g. MOH" },
      { name: "description", label: "Description", type: "textarea" },
      {
        name: "is_active",
        label: "Active",
        type: "checkbox",
        defaultChecked: true,
        help: "Uncheck to disable this agency. It, its indicators and its facilities are then left out of the dashboard, the reports, the weekly digest, the open data API and the AI connector. Nothing is deleted, and ticking it again brings everything back.",
      },
    ],
    list: (d) =>
      d.mdas.map((m) => ({
        id: m.id,
        title: `${m.name} (${m.abbreviation ?? "—"})`,
        subtitle: `${d.sectors.find((s) => s.id === m.sector_id)?.name ?? ""}${m.is_active === false ? " · Disabled" : ""}`,
      })),
  },
  {
    slug: "entities",
    table: "entities",
    label: "Facilities",
    labelSingular: "Facility",
    description: "Concrete units being measured — a hospital, school, project — each under an MDA, located in an LGA, with a type and that type's details.",
    group: "structure",
    collection: "entities",
    fields: [
      { name: "mda_id", label: "MDA", type: "select", required: true, optionsFrom: "mdas" },
      { name: "lga_id", label: "LGA", type: "select", required: true, optionsFrom: "lgas" },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Aba General Hospital" },
      // Saves facility_type_id, entity_type (the type's name) and properties (see facilityRowFields in manage/actions.ts).
      { name: "facility_type_id", label: "Facility type", type: "facility" },
      // Saves latitude, longitude and the gps_* capture details (see gpsRowFields in manage/actions.ts).
      { name: "latitude", label: "GPS position", type: "gps" },
      { name: "description", label: "Description", type: "textarea" },
    ],
    list: (d) =>
      d.entities.map((e) => ({
        id: e.id,
        title: e.name,
        subtitle: `${d.facilityTypes.find((t) => t.id === e.facility_type_id)?.name ?? e.entity_type ?? ""} · ${d.mdas.find((m) => m.id === e.mda_id)?.abbreviation ?? ""} · ${d.lgas.find((l) => l.id === e.lga_id)?.name ?? ""}`,
      })),
  },
  {
    slug: "facility-types",
    table: "facility_types",
    label: "Facility Types",
    labelSingular: "Facility Type",
    description: "Kinds of facility in each sector, e.g. Primary school, Tertiary institution, General Hospital. Each facility has one type.",
    group: "structure",
    collection: "facilityTypes",
    children: [{ slug: "facility-properties", foreignKey: "facility_type_id" }],
    fields: [
      { name: "sector_id", label: "Sector", type: "select", required: true, optionsFrom: "sectors" },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Tertiary institution" },
      { name: "description", label: "Description", type: "textarea" },
      { name: "sort_order", label: "Sort order", type: "number", placeholder: "0" },
    ],
    list: (d) =>
      [...d.facilityTypes]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((t) => {
          const sector = d.sectors.find((s) => s.id === t.sector_id);
          const count = d.entities.filter((e) => e.facility_type_id === t.id).length;
          return {
            id: t.id,
            title: t.name,
            subtitle: `${sector?.name ?? ""} · ${count} facilit${count === 1 ? "y" : "ies"}`,
          };
        }),
  },
  {
    slug: "facility-properties",
    table: "facility_properties",
    label: "Facility Properties",
    labelSingular: "Facility Property",
    description:
      "Details recorded about facilities, such as ownership or category. Set a facility type to ask only that type; leave it blank to ask every type in the sector. Breakdown properties split facility figures on sector pages.",
    group: "structure",
    collection: "facilityProperties",
    primaryField: "label",
    fields: [
      { name: "sector_id", label: "Sector", type: "select", required: true, optionsFrom: "sectors" },
      {
        name: "facility_type_id",
        label: "Facility type",
        type: "select",
        optionsFrom: "facility_types",
        help: "Blank = every facility type in the sector.",
      },
      { name: "label", label: "Label", type: "text", required: true, placeholder: "e.g. Ownership" },
      {
        name: "key",
        label: "Key",
        type: "text",
        required: true,
        placeholder: "e.g. ownership",
        help: "Lowercase letters, digits and _. Use the same key on different types (e.g. ownership) so breakdowns group them.",
      },
      { name: "kind", label: "Answer type", type: "select", required: true, options: PROPERTY_KIND_OPTIONS },
      {
        name: "options",
        label: "Choices",
        type: "options",
        placeholder: "Public\nPrivate\nMission",
        help: "Choice properties only: one choice per line, in display order.",
      },
      { name: "help", label: "Help text", type: "text", placeholder: "Shown under the field on the facility form" },
      { name: "is_required", label: "Required", type: "checkbox", help: "The facility form cannot be saved without it." },
      {
        name: "is_breakdown",
        label: "Break down figures by this",
        type: "checkbox",
        help: "Choice and yes/no only. Splits facility counts and totals on sector pages, e.g. Public 40 · Private 12.",
      },
      { name: "sort_order", label: "Sort order", type: "number", placeholder: "0" },
    ],
    list: (d) =>
      [...d.facilityProperties]
        .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label))
        .map((p) => ({
          id: p.id,
          title: p.label,
          subtitle: `${d.sectors.find((s) => s.id === p.sector_id)?.name ?? ""} · ${
            d.facilityTypes.find((t) => t.id === p.facility_type_id)?.name ?? "All facility types"
          } · ${PROPERTY_KIND_OPTIONS.find((o) => o.value === p.kind)?.label ?? p.kind}${
            p.options.length ? ` (${p.options.join(", ")})` : ""
          }${p.is_breakdown ? " · breakdown" : ""}`,
        })),
  },
  {
    slug: "thematic-areas",
    table: "thematic_areas",
    label: "Thematic Areas",
    labelSingular: "Thematic Area",
    description:
      "Measurement themes under a sector; the frequency here drives which time periods apply. Mark exactly one thematic area per sector as the Sector Dashboard for weekly digests and executive data entry.",
    group: "framework",
    collection: "thematicAreas",
    children: [{ slug: "domains", foreignKey: "thematic_area_id" }],
    fields: [
      { name: "sector_id", label: "Sector", type: "select", required: true, optionsFrom: "sectors" },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Primary Healthcare" },
      { name: "description", label: "Description", type: "textarea" },
      { name: "frequency", label: "Reporting frequency", type: "select", required: true, options: FREQUENCY_OPTIONS },
      { name: "weight", label: "Weight within sector", type: "number", placeholder: "1" },
      {
        name: "is_sector_dashboard",
        label: "Sector Dashboard",
        type: "checkbox",
        help: "Only one thematic area per sector. This set is used for executive data entry and the Monday weekly digest.",
      },
    ],
    list: (d) =>
      d.thematicAreas.map((t) => ({
        id: t.id,
        title: t.name,
        subtitle: `${d.sectors.find((s) => s.id === t.sector_id)?.name ?? ""} · ${t.frequency}${
          t.is_sector_dashboard ? " · Sector Dashboard" : ""
        }`,
      })),
  },
  {
    slug: "domains",
    table: "domains",
    label: "Domains",
    labelSingular: "Domain",
    description: "Measurement domains under a thematic area.",
    group: "framework",
    collection: "domains",
    children: [{ slug: "indicators", foreignKey: "domain_id" }],
    fields: [
      { name: "thematic_area_id", label: "Thematic area", type: "select", required: true, optionsFrom: "thematic_areas" },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Maternal & Child Health" },
      { name: "description", label: "Description", type: "textarea" },
      { name: "weight", label: "Weight within thematic area", type: "number", placeholder: "1" },
      {
        name: "is_published",
        label: "Published",
        type: "checkbox",
        defaultChecked: true,
        help: "Uncheck to hide this domain and all of its indicators from public pages and Present mode. They remain editable in Manage.",
      },
    ],
    list: (d) =>
      d.domains.map((x) => ({
        id: x.id,
        title: x.name,
        subtitle: `${d.thematicAreas.find((t) => t.id === x.thematic_area_id)?.name ?? ""}${
          x.is_published === false ? " · Unpublished" : ""
        }`,
      })),
  },
  {
    slug: "indicators",
    table: "indicators",
    label: "Indicators & Targets",
    labelSingular: "Indicator",
    description: "What is actually measured under each domain, with its unit, direction and official target.",
    group: "framework",
    collection: "indicators",
    fields: [
      { name: "domain_id", label: "Domain", type: "select", required: true, optionsFrom: "domains" },
      {
        name: "collected_at",
        label: "Collected at",
        type: "select",
        required: true,
        options: COLLECTED_AT_OPTIONS.map((o) => ({ value: o.value, label: `${o.label} — ${o.hint}` })),
        help: "Where values are captured. LGA and facility records roll up into the statewide figure; a statewide value entered for an LGA/facility indicator is a manual override that always wins for its period.",
      },
      {
        name: "rollup_method",
        label: "Roll-up method",
        type: "select",
        options: ROLLUP_METHOD_OPTIONS.map((o) => ({ value: o.value, label: `${o.label} — ${o.hint}` })),
        help: "How LGA or facility records combine. Ignored for state-collected indicators.",
      },
      {
        name: "count_operator",
        label: "Count condition",
        type: "select",
        options: COUNT_OPERATOR_OPTIONS.map((o) => ({ value: o.value, label: `value ${o.label} threshold` })),
        help: "Count roll-ups only: a record counts when its value meets this condition.",
      },
      { name: "count_threshold", label: "Count threshold", type: "number", help: "Count roll-ups only, e.g. 80. Leave empty to count any value above 0." },
      {
        name: "count_values",
        label: "Count these score values",
        type: "text",
        placeholder: "e.g. 100",
        help: "Count roll-ups on score indicators: comma-separated option scores that qualify (e.g. 100 for 'Yes'). Overrides the threshold.",
      },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "e.g. Immunization coverage (Penta-3)" },
      { name: "description", label: "Description", type: "textarea" },
      { name: "value_type", label: "Value type", type: "select", required: true, options: INDICATOR_VALUE_TYPE_OPTIONS },
      {
        name: "score_options",
        label: "Score options",
        type: "textarea",
        help: "For score-type indicators, one option per line, e.g. 'Yes = 100' or 'A. Fully met = 100'",
        placeholder: "Yes = 100\nNo = 0",
      },
      { name: "unit", label: "Unit", type: "text", required: true, placeholder: "%, per 1,000, NGN bn…" },
      { name: "direction", label: "Direction", type: "select", required: true, options: DIRECTION_OPTIONS },
      {
        name: "frequency",
        label: "Reporting frequency",
        type: "select",
        options: FREQUENCY_OPTIONS,
        help: "Defaults to monthly. Change manually when an indicator reports weekly, quarterly, yearly, etc.",
      },
      {
        name: "responsible_mda_id",
        label: "Responsible MDA",
        type: "select",
        optionsFrom: "mdas",
        help: "Ministry or agency accountable for reporting this indicator on the Sector Dashboard.",
      },
      { name: "target_value", label: "Target value", type: "number", help: "The level Abia should reach (statewide)" },
      {
        name: "lga_target_value",
        label: "LGA target",
        type: "number",
        help: "Per-LGA target. Leave empty to use the statewide target (rates) or scale it by LGA population (sum/count).",
      },
      {
        name: "facility_target_value",
        label: "Facility target",
        type: "number",
        help: "Per-facility target used for facility and entity scores. Leave empty to use the statewide target (rates).",
      },
      { name: "target_source", label: "Target source", type: "text", placeholder: "SDG, WHO, UN, State Plan…" },
      { name: "weight", label: "Weight within domain", type: "number", placeholder: "1" },
      {
        name: "is_published",
        label: "Published",
        type: "checkbox",
        defaultChecked: true,
        help: "Uncheck to hide this indicator from public pages and Present mode. It remains editable in Manage.",
      },
      {
        name: "featured_rank",
        label: "Featured on sector page (position)",
        type: "number",
        placeholder: "e.g. 1",
        help: "Shows this indicator as a headline figure at the top of its sector page. 1 = first. Leave blank to not feature it.",
      },
    ],
    list: (d) =>
      d.indicators.map((i) => {
        const freq = i.frequency ?? "monthly";
        const mda = d.mdas.find((m) => m.id === i.responsible_mda_id);
        const mdaLabel = mda
          ? mda.abbreviation?.trim() || mda.name
          : null;
        const domain = d.domains.find((x) => x.id === i.domain_id);
        const unpublished =
          i.is_published === false || domain?.is_published === false;
        return {
          id: i.id,
          title: i.name,
          subtitle: `${collectedAt(i)}${collectedAt(i) === "state" ? "" : ` · ${rollupMethodLabel(rollupMethod(i)).toLowerCase()}`} · ${freq}${
            mdaLabel ? ` · ${mdaLabel}` : ""
          } · ${domain?.name ?? ""}${unpublished ? " · Unpublished" : ""} · target ${i.target_value ?? "—"} ${i.unit}`,
        };
      }),
  },
  {
    slug: "time-periods",
    table: "time_periods",
    label: "Time Periods",
    labelSingular: "Time Period",
    description: "The reporting windows results are recorded against, per frequency.",
    group: "framework",
    collection: "timePeriods",
    primaryField: "label",
    fields: [
      { name: "frequency", label: "Frequency", type: "select", required: true, options: FREQUENCY_OPTIONS },
      { name: "label", label: "Label", type: "text", required: true, placeholder: "e.g. 2026 Q3, Jul 2026, 2026" },
      { name: "start_date", label: "Start date", type: "text", required: true, placeholder: "YYYY-MM-DD" },
      { name: "end_date", label: "End date", type: "text", required: true, placeholder: "YYYY-MM-DD" },
    ],
    list: (d) =>
      [...d.timePeriods]
        .sort((a, b) => b.start_date.localeCompare(a.start_date))
        .map((p) => ({ id: p.id, title: p.label, subtitle: `${p.frequency} · ${p.start_date} → ${p.end_date}` })),
  },
];

export function getDataset(slug: string): DatasetSpec | undefined {
  return DATASETS.find((d) => d.slug === slug);
}

/** Singular label for use mid-sentence — keeps acronyms like MDA/LGA intact. */
export function singularLabel(spec: DatasetSpec): string {
  const s = spec.labelSingular;
  return s === s.toUpperCase() ? s : s.toLowerCase();
}

/** Raw records of a dataset from the loaded dashboard snapshot. */
export function recordsOf(data: DashboardData, spec: DatasetSpec): Array<Record<string, unknown>> {
  return data[spec.collection] as unknown as Array<Record<string, unknown>>;
}

export function findRecord(
  data: DashboardData,
  spec: DatasetSpec,
  id: string
): Record<string, unknown> | undefined {
  return recordsOf(data, spec).find((r) => String(r.id) === id);
}

/** Display rows of a child dataset scoped to one parent record. */
export function childRows(
  data: DashboardData,
  child: ChildSpec,
  parentId: string
): Array<{ id: string; title: string; subtitle: string }> {
  const spec = getDataset(child.slug);
  if (!spec) return [];
  const ids = new Set(
    recordsOf(data, spec)
      .filter((r) => String(r[child.foreignKey]) === parentId)
      .map((r) => String(r.id))
  );
  return spec.list(data).filter((row) => ids.has(row.id));
}

/** Human-readable value for a record field (resolves select references). */
export function displayValue(
  data: DashboardData,
  field: FieldSpec,
  value: unknown,
  record?: Record<string, unknown>
): string {
  if (field.type === "gps") {
    const lat = record?.latitude;
    const lng = record?.longitude;
    if (lat == null || lng == null || lat === "" || lng === "") return "—";
    const accuracy = record?.gps_accuracy_m;
    const how = record?.gps_captured_at
      ? `GPS${accuracy != null && accuracy !== "" ? ` ±${Math.round(Number(accuracy))} m` : ""}`
      : "typed in";
    return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)} (${how})`;
  }
  if (field.type === "options") {
    return Array.isArray(value) && value.length ? value.map(String).join(", ") : "—";
  }
  if (field.type === "facility") {
    const type = data.facilityTypes.find((t) => t.id === value);
    if (!type) return typeof record?.entity_type === "string" && record.entity_type ? String(record.entity_type) : "—";
    const values = (record?.properties ?? {}) as Record<string, unknown>;
    const details = propertiesForType(data.facilityProperties, type)
      .filter((p) => values[p.key] != null && values[p.key] !== "")
      .map((p) => `${p.label}: ${p.kind === "yes_no" ? (values[p.key] ? "Yes" : "No") : String(values[p.key])}`);
    return [type.name, ...details].join(" · ");
  }
  if (field.type === "checkbox") {
    return value === true || value === "true" || value === "1" ? "Yes" : "No";
  }
  if (value === null || value === undefined || value === "") return "—";
  if (field.name === "score_options") {
    const formatted = formatScoreOptionsText(value);
    return formatted || "—";
  }
  const opts = field.optionsFrom ? optionsFor(data, field.optionsFrom) : field.options;
  if (opts) return opts.find((o) => o.value === String(value))?.label ?? String(value);
  return typeof value === "number" ? value.toLocaleString() : String(value);
}

/** What the facility form's type + properties widget needs (sent to the browser). */
export interface FacilityFormContext {
  types: Array<{ id: string; sector_id: string; name: string }>;
  properties: Array<{
    sector_id: string;
    facility_type_id: string | null;
    key: string;
    label: string;
    kind: string;
    options: string[];
    help: string | null;
    is_required: boolean;
  }>;
  /** mda id → sector id, so the type list follows the chosen MDA */
  mdaSectors: Record<string, string>;
  sectorNames: Record<string, string>;
}

export function facilityFormContext(data: DashboardData): FacilityFormContext {
  return {
    types: [...data.facilityTypes]
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map(({ id, sector_id, name }) => ({ id, sector_id, name })),
    properties: [...data.facilityProperties]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(({ sector_id, facility_type_id, key, label, kind, options, help, is_required }) => ({
        sector_id,
        facility_type_id,
        key,
        label,
        kind,
        options,
        help,
        is_required,
      })),
    mdaSectors: Object.fromEntries(data.mdas.map((m) => [m.id, m.sector_id])),
    sectorNames: Object.fromEntries(data.sectors.map((s) => [s.id, s.name])),
  };
}

/** Properties that apply to one facility type: type-specific ones win over sector-wide ones with the same key. */
export function propertiesForType<T extends { sector_id: string; facility_type_id: string | null; key: string }>(
  properties: T[],
  type: { id: string; sector_id: string }
): T[] {
  const byKey = new Map<string, T>();
  for (const p of properties) {
    if (p.sector_id !== type.sector_id) continue;
    if (p.facility_type_id && p.facility_type_id !== type.id) continue;
    if (!p.facility_type_id && byKey.has(p.key)) continue;
    byKey.set(p.key, p);
  }
  return [...byKey.values()];
}

/** Select options keyed by field name — for modal forms. */
export function optionsByField(
  data: DashboardData,
  fields: FieldSpec[]
): Record<string, Array<{ value: string; label: string }>> {
  const out: Record<string, Array<{ value: string; label: string }>> = {};
  for (const f of fields) {
    if (f.optionsFrom) out[f.name] = optionsFor(data, f.optionsFrom);
    else if (f.options) out[f.name] = f.options;
  }
  return out;
}

export function optionsFor(
  data: DashboardData,
  source: NonNullable<FieldSpec["optionsFrom"]>
): Array<{ value: string; label: string }> {
  switch (source) {
    case "sectors":
      return data.sectors.map((s) => ({ value: s.id, label: s.name }));
    case "lgas":
      return data.lgas.map((l) => ({ value: l.id, label: l.name }));
    case "mdas":
      return data.mdas.map((m) => ({
        value: m.id,
        label: `${m.name}${m.abbreviation ? ` (${m.abbreviation})` : ""} — ${
          data.sectors.find((s) => s.id === m.sector_id)?.name ?? ""
        }`,
      }));
    case "thematic_areas":
      return data.thematicAreas.map((t) => ({
        value: t.id,
        label: `${t.name} — ${data.sectors.find((s) => s.id === t.sector_id)?.name ?? ""}`,
      }));
    case "domains":
      return data.domains.map((d) => ({
        value: d.id,
        label: `${d.name} — ${data.thematicAreas.find((t) => t.id === d.thematic_area_id)?.name ?? ""}`,
      }));
    case "facility_types":
      return data.facilityTypes.map((t) => ({
        value: t.id,
        label: `${t.name} — ${data.sectors.find((s) => s.id === t.sector_id)?.name ?? ""}`,
      }));
  }
}
