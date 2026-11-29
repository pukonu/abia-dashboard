"use client";

import { useActionState, useState } from "react";
import { createApiKey, type CreateKeyState } from "@/app/manage/api-keys/actions";
import { inputClass } from "@/components/forms";

/**
 * Issues an API key and shows it once. The key comes back through the action's
 * return value, never through the URL, so it does not land in browser history
 * or server logs.
 */
export default function ApiKeyCreateForm({ users }: { users: Array<{ id: string; label: string }> }) {
  const [state, action, pending] = useActionState<CreateKeyState, FormData>(createApiKey, {});
  const [copied, setCopied] = useState(false);

  async function copy(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-4">
      {state.key && (
        <div
          role="status"
          className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-200"
        >
          <div className="font-semibold">Key created for “{state.name}”. Copy it now — it will not be shown again.</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 ring-1 ring-green-200 dark:bg-zinc-900 dark:text-zinc-100 dark:ring-green-900">
              {state.key}
            </code>
            <button
              type="button"
              onClick={() => copy(state.key!)}
              className="rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
      {state.error && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          {state.error}
        </div>
      )}

      {users.length === 0 ? (
        <p className="text-sm text-zinc-500">
          No account can hold a key yet. Create an account with a role other than Guest first.
        </p>
      ) : (
        <form action={action} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">Name of the system</span>
            <input
              id="api-key-name"
              name="name"
              required
              maxLength={80}
              placeholder="e.g. ASPHCDA DHIS2 sync"
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">Acts for</span>
            <select id="api-key-user" name="user_id" required defaultValue="" className={inputClass}>
              <option value="" disabled>
                Choose an account
              </option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-abia px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-abia-dark disabled:opacity-60"
          >
            {pending ? "Creating…" : "Create key"}
          </button>
        </form>
      )}
    </div>
  );
}
