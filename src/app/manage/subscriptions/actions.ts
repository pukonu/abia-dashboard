"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getServerUser, userLabel } from "@/lib/auth";
import { query, queryOne, withTransaction } from "@/lib/db";
import { sendWeeklyDigest, type DigestSendResult } from "@/lib/digest";
import {
  MAX_LIST_MEMBERS,
  MAX_LIST_NAME,
  MAX_PASTE_ADDRESSES,
  normalizeEmail,
  parseAddresses,
  UUID,
} from "@/lib/mailing-lists";
import { requireSuperAdmin } from "@/lib/manage-access";

const PAGE = "/manage/subscriptions";

function fail(message: string, anchor = ""): never {
  redirect(`${PAGE}?err=${encodeURIComponent(message)}${anchor}`);
}

function done(message: string, anchor = ""): never {
  revalidatePath(PAGE);
  redirect(`${PAGE}?msg=${encodeURIComponent(message)}${anchor}`);
}

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Runs a database call and returns its value or its error message. `fail()`
 * and `done()` redirect by throwing, so they are never called inside a try.
 */
async function attempt<T>(run: () => Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await run() };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line describing what a send did, for the flash message. */
function sendSummary(
  result: DigestSendResult,
  target: string,
  what = "the test digest"
): { ok: boolean; message: string } {
  if (result.skippedReason) return { ok: false, message: result.skippedReason };
  const verb = result.dryRun ? "Dry run: built, but did not send," : "Sent";
  if (result.failed.length === 0) {
    return { ok: true, message: `${verb} ${what} to ${target} (${plural(result.sent, "address", "addresses")}).` };
  }
  const first = result.failed
    .slice(0, 3)
    .map((f) => `${f.email}: ${f.error}`)
    .join("; ");
  return {
    ok: false,
    message: `${verb} ${result.sent} of ${result.total}. Failed for ${plural(result.failed.length, "address", "addresses")}: ${first}${result.failed.length > 3 ? "; …" : ""}`,
  };
}

/* ------------------------------------------------------------------ */
/* Subscribers                                                         */
/* ------------------------------------------------------------------ */

export async function sendTestDigest(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  if (!email) fail("Missing email.");

  const sent = await attempt(() => sendWeeklyDigest({ onlyEmails: [email] }));
  if ("error" in sent) fail(sent.error || "Failed to send test digest.");
  const summary = sendSummary(sent.value, email);
  if (!summary.ok) fail(summary.message);
  done(summary.message);
}

const SEND_NOW = "#send-now";

/**
 * Sends the digest now to everyone who receives it (the Monday audience),
 * outside the schedule. One email per address, as on Mondays. The ticked
 * box is checked here so a stray click or a replayed form cannot send it.
 */
export async function sendDigestNow(formData: FormData) {
  await requireSuperAdmin(PAGE);
  if (formData.get("confirm") !== "yes") {
    fail("Tick the box to confirm, then send the digest.", SEND_NOW);
  }

  const sent = await attempt(() => sendWeeklyDigest());
  if ("error" in sent) fail(sent.error || "Failed to send the digest.", SEND_NOW);
  const summary = sendSummary(sent.value, "everyone who receives it", "the digest");
  if (!summary.ok) fail(summary.message, SEND_NOW);
  done(summary.message, SEND_NOW);
}

export async function removeSubscriber(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("id"));
  if (!UUID.test(id)) fail("Missing subscriber id.");

  // An unsubscribe is what keeps the digest from an address that is on a
  // mailing list. Deleting that record would start the emails again.
  const removed = await attempt(async () => {
    const row = await queryOne<{ email: string; unsubscribed: boolean; on_lists: number }>(
      `select d.email, d.unsubscribed_at is not null as unsubscribed,
              (select count(*)::int from mailing_list_members m where m.email = lower(d.email)) as on_lists
         from digest_subscriptions d where d.id = $1`,
      [id]
    );
    if (!row) return "missing" as const;
    if (row.unsubscribed && row.on_lists > 0) return { blocked: row.email };
    await query("delete from digest_subscriptions where id = $1", [id]);
    return "removed" as const;
  });
  if ("error" in removed) fail(removed.error);
  if (removed.value === "missing") fail("That subscriber no longer exists.");
  if (typeof removed.value === "object") {
    fail(
      `${removed.value.blocked} has unsubscribed and is on a mailing list. Remove it from the list first: deleting this record would start sending it the digest again.`
    );
  }
  done("Subscriber removed.");
}

/* ------------------------------------------------------------------ */
/* Mailing lists                                                       */
/* ------------------------------------------------------------------ */

const LISTS = "#mailing-lists";

function listAnchor(id: string): string {
  return `#list-${id}`;
}

function nameError(name: string): string | null {
  if (!name) return "Give the list a name.";
  if (name.length > MAX_LIST_NAME) return `Use a name of at most ${MAX_LIST_NAME} characters.`;
  return null;
}

function isDuplicateName(error: string): boolean {
  return /mailing_lists_name_key|duplicate key/i.test(error);
}

export async function createMailingList(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const name = text(formData.get("name"));
  const description = text(formData.get("description")).slice(0, 500) || null;
  const invalid = nameError(name);
  if (invalid) fail(invalid, LISTS);

  const created = await attempt(() =>
    queryOne<{ id: string }>("insert into mailing_lists (name, description) values ($1, $2) returning id", [
      name,
      description,
    ])
  );
  if ("error" in created) {
    fail(isDuplicateName(created.error) ? `There is already a list called "${name}".` : `Could not create the list: ${created.error}`, LISTS);
  }
  done(`List "${name}" created. Add its addresses below.`, listAnchor(created.value!.id));
}

export async function updateMailingList(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("id"));
  if (!UUID.test(id)) fail("Unknown list.", LISTS);
  const name = text(formData.get("name"));
  const description = text(formData.get("description")).slice(0, 500) || null;
  const invalid = nameError(name);
  if (invalid) fail(invalid, listAnchor(id));

  const saved = await attempt(() =>
    query("update mailing_lists set name = $2, description = $3, updated_at = now() where id = $1 returning id", [
      id,
      name,
      description,
    ])
  );
  if ("error" in saved) {
    fail(isDuplicateName(saved.error) ? `There is already a list called "${name}".` : `Could not save the list: ${saved.error}`, listAnchor(id));
  }
  if (!saved.value.length) fail("That list no longer exists.", LISTS);
  done("List saved.", listAnchor(id));
}

/** The "Receives the weekly digest" switch. */
export async function setMailingListReceivesDigest(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("id"));
  if (!UUID.test(id)) fail("Unknown list.", LISTS);
  const receives = formData.get("receives_digest") === "true";

  const saved = await attempt(() =>
    query<{ name: string }>(
      "update mailing_lists set receives_digest = $2, updated_at = now() where id = $1 returning name",
      [id, receives]
    )
  );
  if ("error" in saved) fail(`Could not save the list: ${saved.error}`, listAnchor(id));
  if (!saved.value.length) fail("That list no longer exists.", LISTS);
  done(
    receives
      ? `"${saved.value[0].name}" will receive the weekly digest.`
      : `"${saved.value[0].name}" will no longer receive the weekly digest.`,
    listAnchor(id)
  );
}

/** Deletes a list and its members. The page asks for confirmation first (?delete=<id>). */
export async function deleteMailingList(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("id"));
  if (!UUID.test(id)) fail("Unknown list.", LISTS);
  if (formData.get("confirmed") !== "yes") redirect(`${PAGE}?delete=${id}${listAnchor(id)}`);

  const removed = await attempt(() =>
    query<{ name: string }>("delete from mailing_lists where id = $1 returning name", [id])
  );
  if ("error" in removed) fail(`Could not delete the list: ${removed.error}`, listAnchor(id));
  if (!removed.value.length) fail("That list no longer exists.", LISTS);
  done(`List "${removed.value[0].name}" deleted.`, LISTS);
}

/** Adds many addresses at once from a pasted block. */
export async function addMailingListMembers(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("id"));
  if (!UUID.test(id)) fail("Unknown list.", LISTS);
  const anchor = listAnchor(id);
  const pasted = String(formData.get("addresses") ?? "");
  if (pasted.length > 200_000) fail(`That is too much text. Paste at most ${MAX_PASTE_ADDRESSES} addresses at a time.`, anchor);

  const parsed = parseAddresses(pasted);
  const entries = parsed.valid.length + parsed.invalid.length + parsed.repeated;
  if (entries === 0) fail("Paste at least one email address.", anchor);
  if (entries > MAX_PASTE_ADDRESSES) {
    fail(`That paste has ${entries} addresses. Add at most ${MAX_PASTE_ADDRESSES} at a time; nothing was added.`, anchor);
  }

  const user = await getServerUser();
  const addedBy = user ? userLabel(user) : null;

  const outcome = await attempt(() =>
    withTransaction(async (db) => {
      // Lock the list so two pastes at once cannot both slip under the cap.
      const list = await db.query<{ id: string }>("select id from mailing_lists where id = $1 for update", [id]);
      if (!list.rows.length) return { missing: true as const };
      const emails = parsed.valid.map((v) => v.email);
      const existing = await db.query<{ email: string }>(
        "select email from mailing_list_members where list_id = $1 and email = any($2::text[])",
        [id, emails]
      );
      const already = new Set(existing.rows.map((r) => r.email));
      const fresh = parsed.valid.filter((v) => !already.has(v.email));
      const current = await db.query<{ n: number }>(
        "select count(*)::int as n from mailing_list_members where list_id = $1",
        [id]
      );
      const room = MAX_LIST_MEMBERS - current.rows[0].n;
      if (fresh.length > room) return { full: true as const, room, wanted: fresh.length };
      if (fresh.length) {
        await db.query(
          `insert into mailing_list_members (list_id, email, name, added_by)
           select $1, e, nullif(n, ''), $4
             from unnest($2::text[], $3::text[]) as t(e, n)
           on conflict (list_id, email) do nothing`,
          [id, fresh.map((v) => v.email), fresh.map((v) => v.name ?? ""), addedBy]
        );
        await db.query("update mailing_lists set updated_at = now() where id = $1", [id]);
      }
      return { added: fresh.length, already: already.size };
    })
  );
  if ("error" in outcome) fail(`Could not add the addresses: ${outcome.error}`, anchor);
  const result = outcome.value;
  if ("missing" in result) fail("That list no longer exists.", LISTS);
  if ("full" in result) {
    fail(
      `A list holds at most ${MAX_LIST_MEMBERS.toLocaleString("en")} addresses. This one has room for ${result.room} more, and the paste has ${result.wanted} new ones; nothing was added.`,
      anchor
    );
  }

  const parts = [`${plural(result.added, "address", "addresses")} added`];
  const duplicates = result.already + parsed.repeated;
  if (duplicates) parts.push(`${duplicates} already on the list`);
  let message = parts.join(", ") + ".";
  if (parsed.invalid.length) {
    const shown = parsed.invalid.slice(0, 8).join(", ");
    const more = parsed.invalid.length > 8 ? ` and ${parsed.invalid.length - 8} more` : "";
    message += ` Not valid email addresses, so not added (${parsed.invalid.length}): ${shown}${more}.`;
  }
  // Nothing added and something wrong: show it as an error so it is not missed.
  if (result.added === 0 && parsed.invalid.length) fail(message, anchor);
  done(message, anchor);
}

export async function removeMailingListMember(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("member_id"));
  if (!UUID.test(id)) fail("Unknown address.", LISTS);

  const removed = await attempt(() =>
    query<{ email: string; list_id: string }>(
      "delete from mailing_list_members where id = $1 returning email, list_id",
      [id]
    )
  );
  if ("error" in removed) fail(`Could not remove the address: ${removed.error}`, LISTS);
  if (!removed.value.length) fail("That address is no longer on the list.", LISTS);
  done(`${removed.value[0].email} removed from the list.`, listAnchor(removed.value[0].list_id));
}

/** Sends the digest now to one list's members only (those who have not unsubscribed). */
export async function sendTestDigestToList(formData: FormData) {
  await requireSuperAdmin(PAGE);
  const id = text(formData.get("id"));
  if (!UUID.test(id)) fail("Unknown list.", LISTS);
  const anchor = listAnchor(id);

  const list = await attempt(() => queryOne<{ name: string }>("select name from mailing_lists where id = $1", [id]));
  if ("error" in list) fail(list.error, anchor);
  if (!list.value) fail("That list no longer exists.", LISTS);

  const sent = await attempt(() => sendWeeklyDigest({ listId: id }));
  if ("error" in sent) fail(sent.error || "Failed to send the test digest.", anchor);
  const summary = sendSummary(sent.value, `the list "${list.value.name}"`);
  if (!summary.ok) fail(summary.message, anchor);
  done(summary.message, anchor);
}
