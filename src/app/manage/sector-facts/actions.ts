"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dbErrorMessage, deleteRows, insertRow } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/manage-access";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs a write and returns its error message, so redirects stay outside the try. */
async function attempt(write: () => Promise<unknown>): Promise<string | null> {
  try {
    await write();
    return null;
  } catch (err) {
    return dbErrorMessage(err);
  }
}

function strOrNull(value: FormDataEntryValue | null): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text || null;
}

function numOrZero(value: FormDataEntryValue | null): number {
  const text = typeof value === "string" ? value.trim() : "";
  const number = Number(text);
  return Number.isFinite(number) ? number : 0;
}

function done(backTo: string, message: string): never {
  revalidatePath("/", "layout");
  redirect(`${backTo}?msg=${encodeURIComponent(message)}`);
}

function fail(backTo: string, message: string): never {
  redirect(`${backTo}?err=${encodeURIComponent(message)}`);
}

export async function createSectorFact(formData: FormData) {
  const backTo = "/manage/sector-facts";
  await requireSuperAdmin(backTo);
  const sectorId = strOrNull(formData.get("sector_id"));
  const label = strOrNull(formData.get("label"));
  const value = strOrNull(formData.get("value"));
  if (!sectorId) fail(backTo, "Pick a sector.");
  if (!label) fail(backTo, "Label is required.");
  if (!value) fail(backTo, "Value is required.");

  if (!UUID.test(sectorId)) fail(backTo, "Pick a sector.");

  const error = await attempt(() =>
    insertRow("sector_facts", {
      sector_id: sectorId,
      label,
      value,
      caption: strOrNull(formData.get("caption")),
      source: strOrNull(formData.get("source")),
      sort_order: numOrZero(formData.get("sort_order")),
    })
  );
  if (error) fail(backTo, `Could not save sector fact: ${error}`);
  done(backTo, "Sector fact saved.");
}

export async function deleteSectorFact(formData: FormData) {
  const backTo = "/manage/sector-facts";
  await requireSuperAdmin(backTo);
  const id = strOrNull(formData.get("id"));
  if (!id || !UUID.test(id)) fail(backTo, "Missing sector fact id.");
  const error = await attempt(() => deleteRows("sector_facts", { id }));
  if (error) fail(backTo, `Could not delete sector fact: ${error}`);
  done(backTo, "Sector fact deleted.");
}
