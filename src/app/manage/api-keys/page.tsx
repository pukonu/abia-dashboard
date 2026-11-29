import Link from "next/link";
import { Flash } from "@/components/forms";
import ApiKeyCreateForm from "@/components/manage/ApiKeyCreateForm";
import { Crumbs, PageHeader, SectionTitle } from "@/components/ui";
import { isMissingApiKeysTable, type ApiKeyRow } from "@/lib/api-keys";
import { MANAGE_ROLE_OPTIONS, requireSuperAdmin } from "@/lib/manage-access";
import { getAdminClient } from "@/lib/supabase-admin";
import { revokeApiKey } from "./actions";

export const metadata = { title: "API keys" };

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default async function ManageApiKeysPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string }>;
}) {
  await requireSuperAdmin("/manage/api-keys");
  const { msg, err } = await searchParams;
  const admin = getAdminClient();

  const header = (
    <>
      <Crumbs items={[{ href: "/manage", label: "Manage" }, { label: "API keys" }]} />
      <PageHeader
        eyebrow="Administration"
        title="API keys"
        subtitle="Let another system publish results into the dashboard. Each key acts for one account and can write only what that account can."
      />
      <Flash msg={msg} err={err} />
    </>
  );

  if (!admin) {
    return (
      <>
        {header}
        <div className="card card-pad text-sm text-zinc-500">
          `SUPABASE_SERVICE_ROLE_KEY` is not configured, so API keys are unavailable.
        </div>
      </>
    );
  }

  const [keysRes, usersRes, rolesRes] = await Promise.all([
    admin
      .from("api_keys")
      .select("id, user_id, name, key_prefix, created_at, last_used_at, revoked_at")
      .order("created_at", { ascending: false }),
    admin.auth.admin.listUsers({ page: 1, perPage: 200 }),
    admin.from("manage_user_roles").select("user_id, role"),
  ]);

  if (keysRes.error && isMissingApiKeysTable(keysRes.error.message)) {
    return (
      <>
        {header}
        <div className="card card-pad text-sm text-zinc-600 dark:text-zinc-300">
          <p className="font-semibold text-zinc-900 dark:text-zinc-100">The publishing API is not switched on yet.</p>
          <p className="mt-1">
            Apply database migration 22 (<code>yarn db:deploy</code> in the webapp), then reload this page to issue the
            first key.
          </p>
        </div>
      </>
    );
  }

  const keys = (keysRes.data ?? []) as ApiKeyRow[];
  const users = usersRes.error ? [] : usersRes.data.users;
  const roleByUser = new Map((rolesRes.data ?? []).map((row) => [row.user_id as string, row.role as string]));
  const roleLabel = (userId: string) =>
    MANAGE_ROLE_OPTIONS.find((option) => option.value === (roleByUser.get(userId) ?? "guest"))?.label ?? "Guest";
  const emailOf = (userId: string) => users.find((user) => user.id === userId)?.email ?? "Deleted account";

  const eligible = users
    .filter((user) => (roleByUser.get(user.id) ?? "guest") !== "guest")
    .map((user) => ({ id: user.id, label: `${user.email ?? user.id} · ${roleLabel(user.id)}` }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const active = keys.filter((key) => !key.revoked_at);
  const revoked = keys.filter((key) => key.revoked_at);

  return (
    <>
      {header}

      <div className="card card-pad">
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Issue a key</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-500">
          Create a dedicated account for each system in{" "}
          <Link href="/manage/users" className="font-medium text-zinc-800 underline dark:text-zinc-200">
            Manage users
          </Link>{" "}
          with only the MDAs or LGAs it reports for, then issue its key here. How to use a key is on the{" "}
          <Link href="/developer" className="font-medium text-zinc-800 underline dark:text-zinc-200">
            Developers page
          </Link>
          .
        </p>
        <div className="mt-4">
          <ApiKeyCreateForm users={eligible} />
        </div>
      </div>

      <SectionTitle hint={`${active.length} in use`}>Active keys</SectionTitle>
      {active.length === 0 ? (
        <div className="card card-pad text-sm text-zinc-500">No keys have been issued.</div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Key</th>
                <th className="px-4 py-3 font-medium">Acts for</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Last used</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {active.map((key) => (
                <tr key={key.id}>
                  <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{key.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-zinc-600 dark:text-zinc-300">{key.key_prefix}…</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-300">
                    {emailOf(key.user_id)}
                    <span className="block text-xs text-zinc-400">{roleLabel(key.user_id)}</span>
                  </td>
                  <td className="px-4 py-3 text-zinc-500">{formatDate(key.created_at)}</td>
                  <td className="px-4 py-3 text-zinc-500">{formatDate(key.last_used_at)}</td>
                  <td className="px-4 py-3 text-right">
                    <form action={revokeApiKey}>
                      <input type="hidden" name="id" value={key.id} />
                      <button
                        type="submit"
                        className="rounded-md border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950"
                      >
                        Revoke
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {revoked.length > 0 && (
        <>
          <SectionTitle hint="Can no longer publish">Revoked keys</SectionTitle>
          <div className="card divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {revoked.map((key) => (
              <div key={key.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-zinc-500">
                <span>
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">{key.name}</span>{" "}
                  <span className="font-mono text-xs">{key.key_prefix}…</span>
                </span>
                <span className="text-xs">Revoked {formatDate(key.revoked_at)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
