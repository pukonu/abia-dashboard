import FacilityTypeField from "@/components/manage/FacilityTypeField";
import GpsField from "@/components/manage/GpsField";
import type { FacilityFormContext, FieldSpec } from "@/lib/manage-config";

export const inputClass =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200/80 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:ring-zinc-800/80";

export const ghostInputClass =
  "w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-zinc-950 placeholder:text-zinc-400 transition-colors hover:border-zinc-200 hover:bg-zinc-50/80 focus:border-zinc-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-zinc-200/80 dark:text-zinc-100 dark:hover:border-zinc-700 dark:hover:bg-zinc-900/80 dark:focus:border-zinc-600 dark:focus:bg-zinc-900 dark:focus:ring-zinc-800/80";

export function FieldLabel({ label, required, help }: { label: string; required?: boolean; help?: string }) {
  return (
    <div className="mb-1">
      <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
        {label}
        {required && <span className="text-red-700"> *</span>}
      </span>
      {help && <span className="ml-2 text-[11px] text-zinc-400">{help}</span>}
    </div>
  );
}

export function FormField({
  field,
  options,
  defaultValue,
  values,
  facility,
}: {
  field: FieldSpec;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: string;
  /** the whole record, for fields that span several columns (gps, facility) */
  values?: Record<string, unknown>;
  /** facility types and properties, for the `facility` field */
  facility?: FacilityFormContext;
}) {
  const opts = options ?? field.options ?? [];
  if (field.type === "gps") {
    return <GpsField values={values} inputClass={inputClass} />;
  }
  if (field.type === "facility") {
    if (!facility) return null;
    return <FacilityTypeField context={facility} values={values} inputClass={inputClass} />;
  }
  if (field.type === "checkbox") {
    const checked =
      defaultValue === undefined
        ? field.defaultChecked === true
        : defaultValue === "true" || defaultValue === "1" || defaultValue === "on";
    return (
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-200 bg-gradient-to-br from-white to-zinc-50 px-4 py-3.5 shadow-sm transition-colors hover:border-zinc-300 dark:border-zinc-700 dark:from-zinc-900 dark:to-zinc-950 dark:hover:border-zinc-600">
        <input
          type="checkbox"
          name={field.name}
          value="true"
          defaultChecked={checked}
          className="mt-0.5 h-5 w-5 rounded-md border-zinc-300 text-emerald-600 focus:ring-emerald-200 dark:border-zinc-600 dark:bg-zinc-900 dark:text-emerald-400"
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-zinc-800 dark:text-zinc-100">
            {field.label}
            {field.required && <span className="text-red-700"> *</span>}
          </span>
          {field.help && (
            <span className="mt-1.5 block text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              {field.help}
            </span>
          )}
        </span>
      </label>
    );
  }
  return (
    <label className="block">
      <FieldLabel label={field.label} required={field.required} help={field.help} />
      {field.type === "textarea" || field.type === "options" ? (
        <textarea
          name={field.name}
          rows={field.type === "options" ? 4 : 2}
          required={field.required}
          placeholder={field.placeholder}
          defaultValue={defaultValue}
          className={inputClass}
        />
      ) : field.type === "select" ? (
        <select
          name={field.name}
          required={field.required}
          defaultValue={defaultValue ?? ""}
          className={inputClass}
        >
          <option value="" disabled>
            Select…
          </option>
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <>
          <input
            type={field.type === "number" ? "number" : "text"}
            step={field.type === "number" ? "any" : undefined}
            name={field.name}
            required={field.required}
            placeholder={field.placeholder}
            defaultValue={defaultValue}
            list={field.suggestions?.length ? `${field.name}-suggestions` : undefined}
            className={inputClass}
          />
          {field.suggestions?.length ? (
            <datalist id={`${field.name}-suggestions`}>
              {field.suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </label>
  );
}

/** Success / error banner fed by ?msg= and ?err= query params. */
export function Flash({ msg, err }: { msg?: string; err?: string }) {
  if (!msg && !err) return null;
  return (
    <div
      className={`mb-4 rounded-md border px-4 py-3 text-sm ${
        err
          ? "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-300"
          : "border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-300"
      }`}
    >
      {err ?? msg}
    </div>
  );
}

export function DemoModeNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
      You are viewing <strong>demo data</strong>. Configuration and data entry write to Supabase —
      switch to <strong>Live</strong> mode (sidebar) with Supabase configured in <code>.env</code> to save.
      Forms below are disabled meanwhile.
    </div>
  );
}
