"use client";

import {
  Gauge,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  Map,
  Settings,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import AiChatWidget from "@/components/AiChatWidget";
import ThemeMenu from "@/components/ThemeMenu";
import { TopBarHeading, TopBarProvider } from "@/components/TopBar";
import { DATA_UNAVAILABLE_MESSAGE, PROVISIONAL_NOTICE_BODY, PROVISIONAL_NOTICE_TITLE } from "@/lib/types";

const NAV: Array<{ href: string; label: string; icon: LucideIcon }> = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/sectors", label: "Sectors", icon: LayoutGrid },
  { href: "/lgas", label: "LGAs", icon: Map },
  { href: "/mdas", label: "MDAs", icon: Landmark },
  { href: "/indicators", label: "Indicators", icon: Gauge },
  { href: "/manage", label: "Manage", icon: Settings },
];

/** Pages of the public website, framed by components/public/PublicSite. */
const PUBLIC_SITE_PATHS = new Set(["/", "/developer", "/support", "/terms", "/privacy"]);

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AppShell({
  dataAvailable,
  provisional = false,
  children,
}: {
  /** false when the database could not be read for this request */
  dataAvailable: boolean;
  /** true while the figures await confirmation by the responsible agencies */
  provisional?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();

  // Sign-in and the public website (home, Developers, Support, Terms, Privacy) bring their own
  // frame: no sidebar, top bar or assistant.
  if (pathname === "/login" || PUBLIC_SITE_PATHS.has(pathname)) {
    return <TopBarProvider>{children}</TopBarProvider>;
  }

  return (
    <TopBarProvider>
      <div className="flex min-h-dvh">
        {/* Desktop sidebar — one step above page ground so it separates in dark mode */}
        <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900 lg:flex">
          <Link href="/" className="flex items-center gap-3 px-6 py-6">
            <Image
              src="/abia-logo.png"
              alt="Seal of the Government of Abia State"
              width={44}
              height={44}
              className="h-11 w-11 rounded-full bg-white object-contain"
              priority
            />
            <span className="leading-tight">
              <span className="display block text-[15px] font-semibold text-white">Abia State</span>
              <span className="block text-xs text-zinc-500">Executive Dashboard</span>
            </span>
          </Link>
          <nav className="mt-3 flex flex-col gap-0.5 px-3">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive(pathname, item.href)
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100"
                }`}
              >
                <item.icon className="h-[18px] w-[18px] shrink-0 opacity-80" strokeWidth={1.5} />
                {item.label}
              </Link>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Desktop top bar — page title / crumbs on the left, appearance on the right */}
          <header className="sticky top-0 z-20 hidden items-center gap-4 border-b border-zinc-200 bg-white/95 px-6 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 lg:flex">
            <TopBarHeading />
            <div className="ml-auto shrink-0">
              <ThemeMenu />
            </div>
          </header>

          {/* Mobile header */}
          <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 lg:hidden">
            <Link href="/" className="flex items-center gap-2.5">
              <Image
                src="/abia-logo.png"
                alt="Seal of the Government of Abia State"
                width={32}
                height={32}
                className="h-8 w-8 rounded-full object-contain"
                priority
              />
              <span className="display text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">
                Abia State Dashboard
              </span>
            </Link>
            <ThemeMenu />
          </header>

          <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-5 sm:px-6 lg:pb-12 lg:pt-6">
            {dataAvailable ? (
              <>
                {provisional && (
                  <div
                    role="note"
                    className="mb-5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
                  >
                    <span className="font-semibold">{PROVISIONAL_NOTICE_TITLE}</span> {PROVISIONAL_NOTICE_BODY}
                  </div>
                )}
                {children}
              </>
            ) : (
              // The database could not be read. Say so plainly instead of
              // rendering pages of empty states that would read as "nothing reported".
              <div role="status" className="mx-auto mt-16 max-w-xl text-center">
                <h1 className="display text-2xl font-medium text-zinc-900 dark:text-zinc-50">
                  Data temporarily unavailable
                </h1>
                <p className="mt-3 text-base leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {DATA_UNAVAILABLE_MESSAGE}
                </p>
                <p className="mt-2 text-sm leading-relaxed text-zinc-500">
                  No figures are shown until the official data can be read.
                </p>
              </div>
            )}
          </main>
        </div>

        {/* Mobile bottom navigation */}
        <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-zinc-200 bg-white/95 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 lg:hidden">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-1 flex-col items-center gap-0.5 pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-2 text-[10px] font-medium ${
                isActive(pathname, item.href)
                  ? "text-zinc-950 dark:text-zinc-50"
                  : "text-zinc-400 dark:text-zinc-500"
              }`}
            >
              <item.icon className="h-5 w-5" strokeWidth={1.5} />
              {item.label}
            </Link>
          ))}
        </nav>
        <AiChatWidget dataAvailable={dataAvailable} />
      </div>
    </TopBarProvider>
  );
}
