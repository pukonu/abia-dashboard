import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Flash, inputClass } from "@/components/forms";
import { getServerUser } from "@/lib/supabase-auth";
import { getAdminClient } from "@/lib/supabase-admin";
import { bootstrapManageUser, signInManageUser } from "../manage/auth-actions";

export const metadata = { title: "Manage sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; msg?: string; err?: string }>;
}) {
  const { next, msg, err } = await searchParams;
  const user = await getServerUser();
  const safeNext = next && next.startsWith("/manage") ? next : "/manage";
  if (user) {
    redirect(safeNext);
  }

  const admin = getAdminClient();
  const firstUserCheck = admin ? await admin.auth.admin.listUsers({ page: 1, perPage: 1 }) : null;
  const needsBootstrap = !firstUserCheck?.error && (firstUserCheck?.data?.users ?? []).length === 0;

  return (
    <main className="flex min-h-dvh flex-col bg-zinc-100 dark:bg-zinc-950">
      <div className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex flex-col items-center text-center">
            <Image
              src="/abia-logo.png"
              alt="Seal of the Government of Abia State"
              width={64}
              height={64}
              className="h-16 w-16 rounded-full bg-white object-contain shadow-sm ring-1 ring-zinc-200 dark:ring-zinc-800"
              priority
            />
            <p className="mt-4 text-xs font-medium uppercase tracking-[0.16em] text-zinc-500">
              Abia State Executive Dashboard
            </p>
            <h1 className="display mt-2 text-2xl font-semibold text-zinc-950 dark:text-white">
              {needsBootstrap ? "Create the first account" : "Sign in to manage data"}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
              {needsBootstrap
                ? "No manage user exists yet. Create the first account, then add others from Manage Users."
                : "For staff who enter data and administer the dashboard."}
            </p>
          </div>

          <Flash msg={msg} err={err} />
          <form
            action={needsBootstrap ? bootstrapManageUser : signInManageUser}
            className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
          >
            <input type="hidden" name="next" value={safeNext} />
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">Email</span>
              <input type="email" name="email" autoComplete="email" required autoFocus className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">Password</span>
              <input
                type="password"
                name="password"
                autoComplete={needsBootstrap ? "new-password" : "current-password"}
                required
                className={inputClass}
              />
            </label>
            <button
              type="submit"
              className="w-full rounded-md bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {needsBootstrap ? "Create first manage user" : "Sign in"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
            <Link href="/" className="inline-flex items-center gap-1 font-medium text-zinc-700 hover:underline dark:text-zinc-300">
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
              Back to the public dashboard
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
