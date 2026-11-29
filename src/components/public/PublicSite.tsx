import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { isDataProvisional } from "@/lib/datasource";
import { PROVISIONAL_NOTICE_BODY, PROVISIONAL_NOTICE_TITLE } from "@/lib/types";

/**
 * Frame of the public website: the home page, Developers, Support, Terms and Privacy.
 *
 * Reference direction: an institutional "public ledger" — a dark zinc opening,
 * a sand footer, a light reading middle, hairline rules instead of card
 * grids, mono stamps for labels and square "ticket" actions. It uses the
 * dashboard's own tokens (Abia red, zinc, Fraunces, Geist, Geist Mono).
 *
 * The dashboard itself (sectors, LGAs, indicators …) keeps the app shell with
 * its sidebar; AppShell hands these paths to this frame instead.
 */

export type PublicPage = "home" | "developer" | "support" | "terms" | "privacy";

const NAV: Array<{ href: string; label: string; page?: PublicPage }> = [
  { href: "/overview", label: "Dashboard" },
  { href: "/sectors", label: "Sectors" },
  { href: "/lgas", label: "LGAs" },
  { href: "/indicators", label: "Indicators" },
  { href: "/developer", label: "Developers", page: "developer" },
  { href: "/support", label: "Support", page: "support" },
];

const FOOTER: Array<{ title: string; links: Array<{ href: string; label: string }> }> = [
  {
    title: "Dashboard",
    links: [
      { href: "/overview", label: "State overview" },
      { href: "/sectors", label: "Sectors" },
      { href: "/lgas", label: "Local Government Areas" },
      { href: "/mdas", label: "Ministries and agencies" },
      { href: "/indicators", label: "All indicators" },
    ],
  },
  {
    title: "Data",
    links: [
      { href: "/developer", label: "API for developers" },
      { href: "/api/v1/indicators?format=csv", label: "Download indicators (CSV)" },
      { href: "/api/reports/state", label: "State report (PDF)" },
      { href: "/subscribe", label: "Weekly email digest" },
    ],
  },
  {
    title: "Help",
    links: [
      { href: "/support", label: "Support" },
      { href: "/support#scores", label: "How scores work" },
      { href: "/support#officers", label: "Help for reporting officers" },
      { href: "/overview#get-the-app", label: "Get the phone app" },
    ],
  },
  {
    title: "Administrators",
    links: [
      { href: "/login", label: "Sign in to Manage" },
      { href: "/support#access", label: "Request an account" },
    ],
  },
];

/** Dark zinc ground of the masthead, the home hero and the inner-page openers. */
export const INK_BAND = "bg-zinc-950 text-zinc-50 dark:bg-zinc-900";

/** Abia red, kept to one band (the administrators' call to action) and the top strip. */
export const RED_BAND = "bg-civic-dark text-zinc-50";

const container = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";

/** Small uppercase mono label, like a stamp on a printed return. */
export function Stamp({ children, inverse = false }: { children: ReactNode; inverse?: boolean }) {
  return (
    <span
      className={`inline-block px-2.5 py-1.5 font-mono text-[11px] font-semibold uppercase leading-none tracking-[0.12em] ${
        inverse ? "bg-zinc-50 text-zinc-950" : "bg-civic text-white"
      }`}
    >
      {children}
    </span>
  );
}

type TicketTone = "solid" | "outline" | "on-dark" | "outline-on-dark";

const TICKET_TONES: Record<TicketTone, string> = {
  solid: "bg-civic text-white hover:bg-civic-dark",
  outline:
    "border border-zinc-300 text-zinc-900 hover:border-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:hover:border-zinc-300",
  "on-dark": "bg-zinc-50 text-zinc-950 hover:bg-white",
  "outline-on-dark": "border border-white/30 text-zinc-50 hover:border-white",
};

/** Square-cornered action. `external` uses a plain anchor (files, API routes). */
export function Ticket({
  href,
  tone = "solid",
  external = false,
  children,
}: {
  href: string;
  tone?: TicketTone;
  external?: boolean;
  children: ReactNode;
}) {
  const className = `inline-flex min-h-11 items-center justify-center rounded-[2px] px-5 py-2.5 font-mono text-[12.5px] font-semibold uppercase tracking-[0.04em] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-civic ${TICKET_TONES[tone]}`;
  return external ? (
    <a href={href} className={className}>
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

/** A reading section on the light ground. */
export function Section({
  id,
  children,
  muted = false,
}: {
  id?: string;
  children: ReactNode;
  muted?: boolean;
}) {
  return (
    <section
      id={id}
      className={`scroll-mt-24 border-t border-zinc-200 dark:border-zinc-800 ${
        muted ? "bg-zinc-50 dark:bg-zinc-900/40" : "bg-white dark:bg-zinc-950"
      }`}
    >
      <div className={`${container} py-14 sm:py-20`}>{children}</div>
    </section>
  );
}

export function SectionHeading({ title, lede }: { title: string; lede?: ReactNode }) {
  return (
    <div className="max-w-2xl">
      <h2 className="display text-balance text-3xl font-medium leading-[1.1] text-zinc-950 dark:text-zinc-50 sm:text-4xl">
        {title}
      </h2>
      {lede && <p className="mt-4 text-base leading-relaxed text-zinc-600 dark:text-zinc-400">{lede}</p>}
    </div>
  );
}

/** Inner-page opener for Developers and Support. */
export function PageOpener({ stamp, title, lede }: { stamp: string; title: string; lede: ReactNode }) {
  return (
    <div className={INK_BAND}>
      <div className={`${container} pb-14 pt-10 sm:pb-20 sm:pt-14`}>
        <Stamp inverse>{stamp}</Stamp>
        <h1 className="display mt-6 max-w-3xl text-balance text-4xl font-medium leading-[1.05] sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-300">{lede}</p>
      </div>
    </div>
  );
}

export default function PublicSite({
  active,
  unavailable = false,
  children,
}: {
  active: PublicPage;
  /** true when the database could not be read, so the page has no figures to show */
  unavailable?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:text-zinc-900"
      >
        Skip to content
      </a>

      <header className={INK_BAND}>
        <div className="bg-civic-dark">
          <div className={`${container} py-2 text-xs text-zinc-100`}>
            An official website of the Government of Abia State
          </div>
        </div>
        <div className={`${container} flex flex-wrap items-center gap-x-6 gap-y-3 py-4`}>
          <Link href="/" className="flex items-center gap-3">
            <Image
              src="/abia-logo.png"
              alt="Seal of the Government of Abia State"
              width={40}
              height={40}
              className="h-10 w-10 rounded-full bg-white object-contain"
              priority
            />
            <span className="display text-lg font-medium leading-tight">Abia State Dashboard</span>
          </Link>
          <nav aria-label="Main" className="order-3 -mx-1 flex w-full gap-1 overflow-x-auto text-sm md:order-none md:w-auto md:flex-1 md:justify-center">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={item.page === active ? "page" : undefined}
                className={`whitespace-nowrap px-2.5 py-1.5 underline-offset-8 hover:underline ${
                  item.page === active ? "text-white underline" : "text-zinc-300 hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto md:ml-0">
            <Ticket href="/login" tone="outline-on-dark">
              Admin sign in
            </Ticket>
          </div>
        </div>
      </header>

      {unavailable && (
        <div
          role="status"
          className="border-b border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          <div className={`${container} py-3 text-sm`}>
            <span className="font-semibold">The dashboard&rsquo;s data is temporarily unavailable.</span> Please try
            again shortly. No figures are shown until the official data can be read.
          </div>
        </div>
      )}

      {!unavailable && isDataProvisional() && (
        <div
          role="note"
          className="border-b border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          <div className={`${container} py-3 text-sm`}>
            <span className="font-semibold">{PROVISIONAL_NOTICE_TITLE}</span> {PROVISIONAL_NOTICE_BODY}
          </div>
        </div>
      )}

      <main id="content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-sand-300 bg-sand-200 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
        <div className={`${container} pb-10 pt-16`}>
          <div className="flex flex-col gap-6 border-b border-zinc-900/15 dark:border-white/15 pb-10 md:flex-row md:items-end md:justify-between">
            <div className="display text-4xl font-medium leading-none sm:text-5xl">Abia State Dashboard</div>
            <p className="display max-w-sm text-xl leading-snug text-zinc-600 dark:text-zinc-300">
              How the state is performing against its targets, published for everyone.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-x-8 gap-y-10 py-10 md:grid-cols-4">
            {FOOTER.map((group) => (
              <div key={group.title}>
                <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500 dark:text-zinc-400">
                  {group.title}
                </div>
                <ul className="mt-4 space-y-2.5 text-sm">
                  {group.links.map((link) => (
                    <li key={link.href}>
                      {link.href.startsWith("/api/") ? (
                        <a href={link.href} className="text-zinc-700 hover:text-zinc-950 hover:underline dark:text-zinc-300 dark:hover:text-white">
                          {link.label}
                        </a>
                      ) : (
                        <Link href={link.href} className="text-zinc-700 hover:text-zinc-950 hover:underline dark:text-zinc-300 dark:hover:text-white">
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="border-t border-zinc-900/15 dark:border-white/15 pt-6 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Government of Abia State. Figures are entered by ministries, agencies and local government officers and
            are updated as they report. When you reuse a figure, cite “Abia State Dashboard” and the date you
            retrieved it.
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              <Link
                href="/terms"
                aria-current={active === "terms" ? "page" : undefined}
                className="font-medium text-zinc-800 underline-offset-4 hover:underline dark:text-zinc-200"
              >
                Terms of use
              </Link>
              <Link
                href="/privacy"
                aria-current={active === "privacy" ? "page" : undefined}
                className="font-medium text-zinc-800 underline-offset-4 hover:underline dark:text-zinc-200"
              >
                Privacy
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
