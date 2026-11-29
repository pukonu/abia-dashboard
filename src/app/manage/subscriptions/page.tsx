import { Mail } from "lucide-react";
import Link from "next/link";
import { Flash } from "@/components/forms";
import { PageHeader, SectionTitle } from "@/components/ui";
import { isEmailConfigured, isEmailDryRun } from "@/lib/email";
import { isMissingRelationError, query } from "@/lib/db";
import {
  countDigestRecipients,
  listMailingListMembers,
  listMailingLists,
  MAX_LIST_MEMBERS,
  MAX_LIST_NAME,
  MAX_PASTE_ADDRESSES,
  type MailingList,
  type MailingListMember,
} from "@/lib/mailing-lists";
import { requireSuperAdmin } from "@/lib/manage-access";
import {
  addMailingListMembers,
  createMailingList,
  deleteMailingList,
  removeMailingListMember,
  removeSubscriber,
  sendDigestNow,
  sendTestDigest,
  sendTestDigestToList,
  setMailingListReceivesDigest,
  updateMailingList,
} from "./actions";

export const metadata = { title: "Digests and mailing lists" };

const fieldClass =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200/80";
const smallButton =
  "rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50";

type Row = {
  id: string;
  email: string;
  name: string | null;
  subscribed_at: string;
  unsubscribed_at: string | null;
  last_sent_at: string | null;
  /** 'subscribe' (the public form) or 'mailing_list' (created when a list was first sent the digest) */
  source: string;
};

/** Small grey tag for subscription records that exist because the address is on a mailing list. */
function SourceTag({ source }: { source: string }) {
  if (source !== "mailing_list") return null;
  return (
    <span className="ml-2 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600">
      from a mailing list
    </span>
  );
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function ManageSubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; delete?: string }>;
}) {
  const { msg, err, delete: deleteId } = await searchParams;
  await requireSuperAdmin("/manage/subscriptions");
  const emailReady = isEmailConfigured();

  let rows: Row[] = [];
  let lists: MailingList[] = [];
  let members: MailingListMember[] = [];
  let recipientCount = 0;
  let loadError: string | null = null;

  try {
    [rows, lists, members, recipientCount] = await Promise.all([
      query<Row>(
        `select id, email, name, subscribed_at, unsubscribed_at, last_sent_at, source
           from digest_subscriptions order by subscribed_at desc`
      ),
      listMailingLists(),
      listMailingListMembers(),
      countDigestRecipients("weekly"),
    ]);
  } catch (error) {
    loadError = isMissingRelationError(error)
      ? "The digest and mailing list tables are not all there yet. Apply the database migrations (yarn db:deploy), then reload."
      : error instanceof Error
        ? error.message
        : String(error);
  }

  const active = rows.filter((r) => !r.unsubscribed_at);
  const inactive = rows.filter((r) => r.unsubscribed_at);
  const membersByList = new Map<string, MailingListMember[]>();
  for (const member of members) {
    membersByList.set(member.list_id, [...(membersByList.get(member.list_id) ?? []), member]);
  }
  const receivingLists = lists.filter((list) => list.receives_digest).length;
  const dryRun = isEmailDryRun();

  return (
    <>
      <PageHeader
        eyebrow="Outreach"
        title="Digests and mailing lists"
        subtitle="Who receives the Monday Abia Scorecard Digest PDF: people who signed up at /subscribe, and the mailing lists you keep here."
        actions={
          <Link
            href="/api/reports/weekly-digest"
            className="inline-flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            Preview digest PDF
          </Link>
        }
      />

      <Flash msg={msg} err={err} />

      {!emailReady && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Email delivery needs Amazon SES credentials:{" "}
          <code className="rounded bg-amber-100 px-1">AWS_ACCESS_KEY_ID</code> and{" "}
          <code className="rounded bg-amber-100 px-1">AWS_SECRET_ACCESS_KEY</code> in{" "}
          <code className="rounded bg-amber-100 px-1">.env</code> (on Amplify,{" "}
          <code className="rounded bg-amber-100 px-1">SES_ACCESS_KEY_ID</code> and{" "}
          <code className="rounded bg-amber-100 px-1">SES_SECRET_ACCESS_KEY</code>). Mail is sent from{" "}
          <code className="rounded bg-amber-100 px-1">noreply@abiaworkspace.com</code>. Subscriptions can
          still be collected.
        </div>
      )}

      {dryRun && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Email dry-run mode is on (<code className="rounded bg-amber-100 px-1">EMAIL_DRY_RUN=true</code>): digests
          are built and logged on the server, but no email is sent.
        </div>
      )}

      {loadError ? (
        <div className="card card-pad text-sm text-red-800">{loadError}</div>
      ) : (
        <>
          <div className="mb-4 rounded-md border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-sm text-zinc-700" data-testid="recipient-count">
            The next weekly digest will go to{" "}
            <strong className="font-semibold text-zinc-900">
              {recipientCount.toLocaleString("en")} {recipientCount === 1 ? "address" : "addresses"}
            </strong>
            : subscribers plus the members of {receivingLists} mailing {receivingLists === 1 ? "list" : "lists"} that{" "}
            {receivingLists === 1 ? "receives" : "receive"} it, each address once, leaving out everyone who has
            unsubscribed.
          </div>

          <form
            id="send-now"
            action={sendDigestNow}
            className="card card-pad mb-6 flex scroll-mt-24 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="max-w-2xl">
              <div className="text-sm font-semibold text-zinc-900">Send the digest now</div>
              <p className="mt-1 text-sm text-zinc-500">
                Sends today&rsquo;s digest straight away, without waiting for Monday, to the{" "}
                {recipientCount.toLocaleString("en")} {recipientCount === 1 ? "address" : "addresses"} above. Each
                person gets their own email with their own unsubscribe link; nobody sees anyone else&rsquo;s address.
                Monday&rsquo;s scheduled digest still goes out as usual.
              </p>
              <label className="mt-2 flex items-start gap-2 text-sm text-zinc-700">
                <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 h-4 w-4" />
                <span>
                  Yes, email the digest to {recipientCount.toLocaleString("en")}{" "}
                  {recipientCount === 1 ? "address" : "addresses"} now.
                </span>
              </label>
            </div>
            <button
              type="submit"
              disabled={!emailReady || recipientCount === 0}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-abia px-4 py-2 text-sm font-semibold text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Mail className="h-4 w-4" strokeWidth={1.5} />
              Send digest now
            </button>
          </form>

          <div className="mb-6 grid gap-3 sm:grid-cols-3">
            <div className="card card-pad">
              <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Active</div>
              <div className="mt-1 display text-2xl font-semibold text-zinc-900">{active.length}</div>
            </div>
            <div className="card card-pad">
              <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Unsubscribed</div>
              <div className="mt-1 display text-2xl font-semibold text-zinc-900">{inactive.length}</div>
            </div>
            <div className="card card-pad">
              <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Public signup</div>
              <Link href="/subscribe" className="mt-2 inline-flex items-center gap-2 text-sm font-medium text-abia hover:underline">
                <Mail className="h-4 w-4" strokeWidth={1.5} />
                Open subscribe form
              </Link>
            </div>
          </div>


          <div id="mailing-lists" className="scroll-mt-24">
            <SectionTitle hint={`${lists.length} ${lists.length === 1 ? "list" : "lists"}`}>Mailing lists</SectionTitle>
          </div>
          <p className="mb-3 max-w-3xl text-sm text-zinc-500">
            A mailing list is a set of addresses you choose, for example commissioners or permanent secretaries.
            Every list whose switch is on gets the weekly digest. Each email carries the person&rsquo;s own
            unsubscribe link, and an address that has unsubscribed is never sent the digest, whatever lists it is on.
          </p>

          <form action={createMailingList} className="card card-pad mb-4 grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-zinc-700">New list name</span>
              <input name="name" required maxLength={MAX_LIST_NAME} placeholder="e.g. Commissioners" className={fieldClass} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-zinc-700">Description (optional)</span>
              <input name="description" maxLength={500} placeholder="Who is on it" className={fieldClass} />
            </label>
            <button
              type="submit"
              className="rounded-md bg-zinc-950 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-zinc-800"
            >
              Create list
            </button>
          </form>

          {lists.length === 0 ? (
            <div className="card card-pad mb-6 text-sm text-zinc-500">
              No mailing lists yet. Create one above, then paste its addresses.
            </div>
          ) : (
            <div className="mb-6 space-y-4">
              {lists.map((list) => {
                const listMembers = membersByList.get(list.id) ?? [];
                const eligible = list.member_count - list.unsubscribed_count;
                const room = MAX_LIST_MEMBERS - list.member_count;
                return (
                  <section key={list.id} id={`list-${list.id}`} className="card card-pad scroll-mt-24" data-list-name={list.name}>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h3 className="display text-base font-semibold text-zinc-900">{list.name}</h3>
                        {list.description && <p className="mt-0.5 text-sm text-zinc-500">{list.description}</p>}
                        <p className="mt-1 text-xs text-zinc-500">
                          {list.member_count.toLocaleString("en")} {list.member_count === 1 ? "address" : "addresses"}
                          {list.unsubscribed_count > 0
                            ? ` · ${list.unsubscribed_count} unsubscribed, so ${eligible} can be sent the digest`
                            : ""}
                        </p>
                      </div>
                      <form action={setMailingListReceivesDigest} className="flex shrink-0 items-center gap-2">
                        <input type="hidden" name="id" value={list.id} />
                        <input type="hidden" name="receives_digest" value={list.receives_digest ? "false" : "true"} />
                        <span className="text-xs font-medium text-zinc-700" id={`switch-label-${list.id}`}>
                          Receives the weekly digest
                        </span>
                        <button
                          type="submit"
                          role="switch"
                          aria-checked={list.receives_digest}
                          aria-labelledby={`switch-label-${list.id}`}
                          title={list.receives_digest ? "On. Select to switch off." : "Off. Select to switch on."}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-400 focus:ring-offset-2 ${
                            list.receives_digest ? "bg-green-600" : "bg-zinc-300"
                          }`}
                        >
                          <span
                            className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                              list.receives_digest ? "translate-x-5" : "translate-x-0.5"
                            }`}
                          />
                        </button>
                        <span className="w-6 text-xs font-semibold text-zinc-700">{list.receives_digest ? "On" : "Off"}</span>
                      </form>
                    </div>

                    {deleteId === list.id && (
                      <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert">
                        <p className="font-semibold">
                          Delete &ldquo;{list.name}&rdquo; and its {list.member_count.toLocaleString("en")}{" "}
                          {list.member_count === 1 ? "address" : "addresses"}?
                        </p>
                        <p className="mt-1">
                          This cannot be undone. People on it who also subscribed themselves keep their own
                          subscription.
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <form action={deleteMailingList}>
                            <input type="hidden" name="id" value={list.id} />
                            <input type="hidden" name="confirmed" value="yes" />
                            <button
                              type="submit"
                              className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-800"
                            >
                              Yes, delete this list
                            </button>
                          </form>
                          <Link
                            href={`/manage/subscriptions#list-${list.id}`}
                            className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50"
                          >
                            Keep it
                          </Link>
                        </div>
                      </div>
                    )}

                    <form action={addMailingListMembers} className="mt-4">
                      <input type="hidden" name="id" value={list.id} />
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-zinc-700">Add addresses</span>
                        <textarea
                          name="addresses"
                          rows={3}
                          required
                          placeholder={"ada@abiastate.gov.ng, Chidi Okoro <chidi@abiastate.gov.ng>\nngozi@abiastate.gov.ng"}
                          className={`${fieldClass} font-mono text-xs`}
                        />
                      </label>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          disabled={room <= 0}
                          className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Add to list
                        </button>
                        <p className="text-xs text-zinc-500">
                          Paste up to {MAX_PASTE_ADDRESSES} at a time, separated by commas, semicolons, spaces or new
                          lines. &ldquo;Name &lt;email&gt;&rdquo; works too.{" "}
                          {room <= 0
                            ? `This list is full (${MAX_LIST_MEMBERS.toLocaleString("en")} addresses).`
                            : `Room for ${room.toLocaleString("en")} more.`}
                        </p>
                      </div>
                    </form>

                    <details className="mt-4" open={listMembers.length > 0 && listMembers.length <= 25}>
                      <summary className="cursor-pointer text-xs font-semibold text-zinc-700">
                        {listMembers.length === 0
                          ? "No addresses yet"
                          : `Show the ${listMembers.length.toLocaleString("en")} ${listMembers.length === 1 ? "address" : "addresses"}`}
                      </summary>
                      {listMembers.length > 0 && (
                        <ul className="mt-2 divide-y divide-zinc-100 rounded-md border border-zinc-200">
                          {listMembers.map((member) => (
                            <li key={member.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                              <div className="min-w-0">
                                <span className={`break-all font-medium ${member.unsubscribed_at ? "text-zinc-500" : "text-zinc-900"}`}>
                                  {member.email}
                                </span>
                                {member.name && <span className="ml-2 text-zinc-500">{member.name}</span>}
                                {member.unsubscribed_at && (
                                  <span
                                    className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                                    title={`Unsubscribed ${fmtWhen(member.unsubscribed_at)}`}
                                  >
                                    Unsubscribed · will not get the digest
                                  </span>
                                )}
                              </div>
                              <form action={removeMailingListMember} className="shrink-0">
                                <input type="hidden" name="member_id" value={member.id} />
                                <button type="submit" className={smallButton} aria-label={`Remove ${member.email} from ${list.name}`}>
                                  Remove
                                </button>
                              </form>
                            </li>
                          ))}
                        </ul>
                      )}
                    </details>

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-4">
                      <form action={sendTestDigestToList}>
                        <input type="hidden" name="id" value={list.id} />
                        <button type="submit" disabled={!emailReady || eligible === 0} className={smallButton}>
                          Send test digest to this list
                        </button>
                      </form>
                      <span className="text-xs text-zinc-500">
                        Sends the digest now to {eligible.toLocaleString("en")} {eligible === 1 ? "address" : "addresses"} on
                        this list{list.receives_digest ? "" : " (even though its switch is off)"}.
                      </span>
                      {deleteId !== list.id && (
                        <Link
                          href={`/manage/subscriptions?delete=${list.id}#list-${list.id}`}
                          className="ml-auto rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-50"
                        >
                          Delete list
                        </Link>
                      )}
                    </div>

                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs font-semibold text-zinc-700">Rename or describe</summary>
                      <form action={updateMailingList} className="mt-3 grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                        <input type="hidden" name="id" value={list.id} />
                        <label className="block">
                          <span className="mb-1 block text-xs font-semibold text-zinc-700">Name</span>
                          <input name="name" required maxLength={MAX_LIST_NAME} defaultValue={list.name} className={fieldClass} />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-xs font-semibold text-zinc-700">Description</span>
                          <input name="description" maxLength={500} defaultValue={list.description ?? ""} className={fieldClass} />
                        </label>
                        <button
                          type="submit"
                          className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50"
                        >
                          Save
                        </button>
                      </form>
                    </details>
                  </section>
                );
              })}
            </div>
          )}

          <SectionTitle hint="Currently receiving the Monday email">Active subscribers</SectionTitle>
          {active.length === 0 ? (
            <div className="card card-pad text-sm text-zinc-500">No active subscribers yet.</div>
          ) : (
            <div className="card overflow-hidden">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Email</th>
                    <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Name</th>
                    <th className="hidden px-4 py-2.5 font-medium md:table-cell">Subscribed</th>
                    <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Last sent</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {active.map((row) => (
                    <tr key={row.id}>
                      <td className="px-4 py-3 font-medium text-zinc-900">
                        {row.email}
                        <SourceTag source={row.source} />
                      </td>
                      <td className="hidden px-4 py-3 text-zinc-600 sm:table-cell">{row.name ?? "—"}</td>
                      <td className="hidden px-4 py-3 text-zinc-500 md:table-cell">{fmtWhen(row.subscribed_at)}</td>
                      <td className="hidden px-4 py-3 text-zinc-500 lg:table-cell">{fmtWhen(row.last_sent_at)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <form action={sendTestDigest}>
                            <input type="hidden" name="email" value={row.email} />
                            <button
                              type="submit"
                              disabled={!emailReady}
                              className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Send test
                            </button>
                          </form>
                          <form action={removeSubscriber}>
                            <input type="hidden" name="id" value={row.id} />
                            <button
                              type="submit"
                              className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-50"
                            >
                              Remove
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {inactive.length > 0 && (
            <>
              <SectionTitle hint="Opted out">Unsubscribed</SectionTitle>
              <div className="card overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Email</th>
                      <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Name</th>
                      <th className="px-4 py-2.5 font-medium">Unsubscribed</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {inactive.map((row) => (
                      <tr key={row.id} className="text-zinc-500">
                        <td className="px-4 py-3">
                          {row.email}
                          <SourceTag source={row.source} />
                        </td>
                        <td className="hidden px-4 py-3 sm:table-cell">{row.name ?? "—"}</td>
                        <td className="px-4 py-3">{fmtWhen(row.unsubscribed_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <form action={removeSubscriber}>
                            <input type="hidden" name="id" value={row.id} />
                            <button
                              type="submit"
                              className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50"
                            >
                              Delete
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
