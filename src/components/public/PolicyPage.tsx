import Link from "next/link";
import type { ReactNode } from "react";
import PublicSite, { PageOpener, type PublicPage } from "@/components/public/PublicSite";

/**
 * Layout shared by the Terms of use and Privacy pages: the public-site frame,
 * an opener, an "on this page" list and reading sections.
 */

/** Set NEXT_PUBLIC_SUPPORT_EMAIL to show a contact address (same setting as the Support page). */
export const SUPPORT_EMAIL = (process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "").trim();

export type PolicySection = { id: string; title: string; body: ReactNode };

export default function PolicyPage({
  active,
  stamp,
  title,
  lede,
  updated,
  sections,
}: {
  active: PublicPage;
  stamp: string;
  title: string;
  lede: ReactNode;
  /** Date the text was last changed, as shown to readers. */
  updated: string;
  sections: PolicySection[];
}) {
  return (
    <PublicSite active={active}>
      <PageOpener stamp={stamp} title={title} lede={lede} />

      <div className="bg-white dark:bg-zinc-950">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:px-8 lg:py-16">
          <nav aria-label="On this page" className="hidden lg:block">
            <div className="sticky top-8">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                On this page
              </div>
              <ul className="mt-4 space-y-2.5 border-l border-zinc-200 text-sm dark:border-zinc-800">
                {sections.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="-ml-px block border-l border-transparent pl-4 text-zinc-600 hover:border-civic hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50"
                    >
                      {section.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>

          <div className="min-w-0 max-w-3xl">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
              Last updated {updated}
            </p>
            {sections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                className="scroll-mt-24 border-t border-zinc-200 py-10 first-of-type:mt-6 dark:border-zinc-800"
              >
                <h2 className="display text-2xl font-medium leading-tight text-zinc-950 dark:text-zinc-50 sm:text-3xl">
                  {section.title}
                </h2>
                <div className="mt-4 space-y-4 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300 [&_a]:font-medium [&_a]:text-civic [&_a]:underline dark:[&_a]:text-civic-soft [&_strong]:font-semibold [&_strong]:text-zinc-950 dark:[&_strong]:text-zinc-50 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
                  {section.body}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </PublicSite>
  );
}

/** How to reach the dashboard team, worded as on the Support page. */
export function ContactRoute({ about }: { about: string }) {
  return SUPPORT_EMAIL ? (
    <>
      <p>For {about}, write to the dashboard team at:</p>
      <p className="select-all font-mono text-base text-zinc-950 dark:text-zinc-50">{SUPPORT_EMAIL}</p>
    </>
  ) : (
    <p>
      For {about}, officers should contact their ministry, agency or LGA&rsquo;s desk officer, who will raise it with
      the dashboard team. Other ways to get help are on the <Link href="/support#contact">Support page</Link>.
    </p>
  );
}
