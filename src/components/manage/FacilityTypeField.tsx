"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FacilityFormContext } from "@/lib/manage-config";
import { propertiesForType } from "@/lib/manage-config";

function str(value: unknown): string {
  return value == null ? "" : String(value);
}

/**
 * Facility type picker plus the properties of the chosen type. The type list
 * follows the MDA chosen in the same form (an MDA belongs to one sector), and
 * the property inputs change with the type: a tertiary institution asks for
 * its category, a primary school for day or boarding. Inputs are named
 * `prop:<key>`; the server checks them against the definitions.
 */
export default function FacilityTypeField({
  context,
  values = {},
  inputClass,
}: {
  context: FacilityFormContext;
  values?: Record<string, unknown>;
  inputClass: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mdaId, setMdaId] = useState(str(values.mda_id));
  const [typeId, setTypeId] = useState(str(values.facility_type_id));
  const saved = (values.properties ?? {}) as Record<string, unknown>;

  // Follow the MDA select elsewhere in the same form.
  useEffect(() => {
    const form = ref.current?.closest("form");
    const select = form?.querySelector<HTMLSelectElement>('select[name="mda_id"]');
    if (!select) return;
    setMdaId(select.value);
    const onChange = () => setMdaId(select.value);
    select.addEventListener("change", onChange);
    return () => select.removeEventListener("change", onChange);
  }, []);

  const sectorId = mdaId ? context.mdaSectors[mdaId] : undefined;
  const types = useMemo(
    () => (sectorId ? context.types.filter((t) => t.sector_id === sectorId) : context.types),
    [context.types, sectorId]
  );
  const type = types.find((t) => t.id === typeId) ?? null;
  const properties = type ? propertiesForType(context.properties, type) : [];

  return (
    <div ref={ref} className="grid gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">Facility type</span>
        <select
          name="facility_type_id"
          value={type ? type.id : ""}
          onChange={(e) => setTypeId(e.target.value)}
          className={inputClass}
        >
          <option value="">{types.length ? "Select…" : "No facility types for this sector yet"}</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {sectorId ? "" : ` — ${context.sectorNames[t.sector_id] ?? ""}`}
            </option>
          ))}
        </select>
        {!type && str(values.entity_type) && (
          <span className="mt-1 block text-[11px] text-zinc-500">
            Recorded before types existed as “{str(values.entity_type)}”. Pick its type to record its details.
          </span>
        )}
        {types.length === 0 && (
          <span className="mt-1 block text-[11px] text-zinc-500">
            Add facility types under Manage › Facility Types.
          </span>
        )}
      </label>

      {type && properties.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {properties.map((p) => {
            const name = `prop:${p.key}`;
            const current = saved[p.key];
            const label = (
              <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                {p.label}
                {p.is_required && <span className="text-red-700"> *</span>}
              </span>
            );
            const help = p.help ? <span className="mt-1 block text-[11px] text-zinc-500">{p.help}</span> : null;
            // the key includes the type so inputs reset when the type changes
            const k = `${type.id}:${p.key}`;
            if (p.kind === "choice" || p.kind === "yes_no") {
              const options =
                p.kind === "yes_no"
                  ? [
                      { v: "yes", l: "Yes" },
                      { v: "no", l: "No" },
                    ]
                  : p.options.map((o) => ({ v: o, l: o }));
              const initial =
                p.kind === "yes_no" ? (current === true ? "yes" : current === false ? "no" : "") : str(current);
              return (
                <label key={k} className="block">
                  {label}
                  <select name={name} defaultValue={initial} required={p.is_required} className={inputClass}>
                    <option value="">{p.is_required ? "Select…" : "Not recorded"}</option>
                    {options.map((o) => (
                      <option key={o.v} value={o.v}>
                        {o.l}
                      </option>
                    ))}
                  </select>
                  {help}
                </label>
              );
            }
            return (
              <label key={k} className="block">
                {label}
                <input
                  type={p.kind === "number" ? "number" : "text"}
                  step={p.kind === "number" ? "any" : undefined}
                  name={name}
                  defaultValue={str(current)}
                  required={p.is_required}
                  className={inputClass}
                />
                {help}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
