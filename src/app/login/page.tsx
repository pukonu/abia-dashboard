import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Flash, inputClass } from "@/components/forms";
import { countUsers, getServerUser, isAuthConfigured } from "@/lib/auth";
import { canEnterResults, getManageAccess } from "@/lib/manage-access";
import { getMicrosoftSsoConfig } from "@/lib/microsoft-sso";
import { safeManagePath } from "@/lib/safe-next";
import {
  bootstrapManageUser,
  signInManageUser,
  signInWithMicrosoft,
  signOutManageUser,
} from "../manage/auth-actions";

export const metadata = { title: "Manage sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; msg?: string; err?: string }>;
}) {
  const { next, msg, err } = await searchParams;
  const user = await getServerUser();
  const safeNext = safeManagePath(next);
  if (user) {
    const access = await getManageAccess();
    if (access && canEnterResults(access)) {
      redirect(safeNext);
    }
    // Signed in without a role (every first-time Microsoft user): view-only.
    return (
      <LoginShell
        title="You are signed in"
        subtitle="Your account can view the dashboard, but has not been given a role in the Manage console yet."
      >
        <Flash msg={msg} err={err} />
        <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 text-sm shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <p className="break-words font-medium text-zinc-900 dark:text-white">{user.email ?? "Signed-in user"}</p>
          <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
            Ask a dashboard administrator to assign your role under Manage → Users. Once that is done, sign in
            again to enter data.
          </p>
          <form action={signOutManageUser}>
            <button
              type="submit"
              className="w-full rounded-md border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              Sign out
            </button>
          </form>
        </div>
      </LoginShell>
    );
  }

  // First-user setup is offered only when the database answers and holds no account at all.
  let needsBootstrap = false;
  if (isAuthConfigured()) {
    try {
      needsBootstrap = (await countUsers()) === 0;
    } catch (error) {
      console.error("Could not count accounts:", error instanceof Error ? error.message : error);
    }
  }
  // The first account is created with a password; Microsoft sign-in is offered once it exists.
  const showMicrosoft = !needsBootstrap && getMicrosoftSsoConfig() !== null;

  return (
    <LoginShell
      title={needsBootstrap ? "Create the first account" : "Sign in to manage data"}
      subtitle={
        needsBootstrap
          ? "No manage user exists yet. Create the first account, then add others from Manage Users."
          : "For staff who enter data and administer the dashboard."
      }
    >
      <Flash msg={msg} err={err} />
      {showMicrosoft && (
        <>
          <form action={signInWithMicrosoft}>
            <input type="hidden" name="next" value={safeNext} />
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-3 rounded-md border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-900 shadow-sm transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white dark:hover:bg-zinc-800"
            >
              <MicrosoftMark />
              Sign in with Microsoft
            </button>
          </form>
          <p className="mt-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
            Use your government Office 365 work account.
          </p>
          <div className="my-5 flex items-center gap-3 text-xs uppercase tracking-wide text-zinc-400" role="separator">
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
            or with a password
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          </div>
        </>
      )}
      <form
        action={needsBootstrap ? bootstrapManageUser : signInManageUser}
        className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
      >
        <input type="hidden" name="next" value={safeNext} />
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">Email</span>
          <input
            type="email"
            name="email"
            autoComplete="email"
            required
            autoFocus={!showMicrosoft}
            className={inputClass}
          />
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
    </LoginShell>
  );
}

/** The four-square Microsoft mark, as Microsoft's sign-in button guidance shows it. */
function MicrosoftMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 21 21">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

function LoginShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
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
              {title}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
              {subtitle}
            </p>
          </div>

          {children}

          <p className="mt-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
            <Link href="/" className="inline-flex items-center gap-1 font-medium text-zinc-700 hover:underline dark:text-zinc-300">
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
              Back to the public dashboard
            </Link>
          </p>
          <p className="mt-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
            <Link href="/terms" className="hover:underline">
              Terms of use
            </Link>
            <span aria-hidden className="mx-2">·</span>
            <Link href="/privacy" className="hover:underline">
              Privacy
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
