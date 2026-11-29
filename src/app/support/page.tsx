import Link from "next/link";
import type { ReactNode } from "react";
import PublicSite, { PageOpener, Ticket } from "@/components/public/PublicSite";
import { pwaInstallUrl, pwaUrlLabel } from "@/lib/pwa-url";

/**
 * Support: help for the public reading the dashboard and for the officers
 * who report into it.
 */

export const metadata = {
  title: "Support",
  description:
    "Help with reading the Abia State Dashboard, how scores are worked out, and guidance for ministry, agency and LGA officers who report results.",
};

/** Set NEXT_PUBLIC_SUPPORT_EMAIL to show a contact address on this page. */
const SUPPORT_EMAIL = (process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "").trim();

const SECTIONS = [
  { id: "reading", label: "Reading the dashboard" },
  { id: "scores", label: "How scores work" },
  { id: "data", label: "Questions about a figure" },
  { id: "officers", label: "For reporting officers" },
  { id: "app", label: "The phone app and offline use" },
  { id: "access", label: "Accounts and access" },
  { id: "contact", label: "Contact" },
];

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-zinc-200 py-12 first:border-t-0 first:pt-0 dark:border-zinc-800">
      <h2 className="display text-3xl font-medium leading-tight text-zinc-950 dark:text-zinc-50">{title}</h2>
      <div className="mt-5 space-y-4 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300 [&_a]:font-medium [&_a]:text-civic [&_a]:underline dark:[&_a]:text-civic-soft">
        {children}
      </div>
    </section>
  );
}

function Question({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div className="border-t border-zinc-200 pt-5 dark:border-zinc-800">
      <h3 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{q}</h3>
      <div className="mt-2 space-y-3">{children}</div>
    </div>
  );
}

const BANDS: Array<{ label: string; range: string; color: string; meaning: string }> = [
  { label: "Excellent", range: "95 to 100", color: "#38bdf8", meaning: "At or very near the target." },
  { label: "Meets expectation", range: "70 to 94", color: "#22c55e", meaning: "On course." },
  { label: "Close", range: "50 to 69", color: "#f97316", meaning: "Some way short of the target." },
  { label: "Off track", range: "Below 50", color: "#ef4444", meaning: "Less than halfway to the target." },
  { label: "Not yet reported", range: "No score", color: "#a1a1aa", meaning: "No figure has been reported. This is a reporting gap, not a poor result." },
];

export default function SupportPage() {
  return (
    <PublicSite active="support">
      <PageOpener
        stamp="Support"
        title="Help with the dashboard"
        lede="How to read the figures, how scores are worked out, and what to do if you report results for a ministry, agency or Local Government Area."
      />

      <div className="bg-white dark:bg-zinc-950">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:px-8 lg:py-16">
          <nav aria-label="On this page" className="hidden lg:block">
            <div className="sticky top-8">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                On this page
              </div>
              <ul className="mt-4 space-y-2.5 border-l border-zinc-200 text-sm dark:border-zinc-800">
                {SECTIONS.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="-ml-px block border-l border-transparent pl-4 text-zinc-600 hover:border-civic hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50"
                    >
                      {section.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>

          <div className="min-w-0 max-w-3xl">
            <Part id="reading" title="Reading the dashboard">
              <p>
                The dashboard shows how Abia State is doing against the targets it has set. It is organised two ways,
                and you can start from either.
              </p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  <strong className="font-semibold text-zinc-950 dark:text-zinc-50">By subject.</strong> A{" "}
                  <Link href="/sectors">sector</Link> such as Health or Education is divided into thematic areas,
                  then domains, then individual <Link href="/indicators">indicators</Link>.
                </li>
                <li>
                  <strong className="font-semibold text-zinc-950 dark:text-zinc-50">By place and office.</strong> Each{" "}
                  <Link href="/lgas">Local Government Area</Link> and each{" "}
                  <Link href="/mdas">ministry, department or agency</Link> has its own page, down to individual
                  facilities such as a hospital or a school.
                </li>
              </ul>
              <p>
                Every indicator page shows the latest figure, the target, the national figure where there is one, and
                how the figure has moved over time.
              </p>
            </Part>

            <Part id="scores" title="How scores work">
              <p>
                Indicators are measured in different units: percentages, counts, rates per thousand. To compare and
                combine them, each one is turned into a score from 0 to 100 that says how close the latest figure is
                to its target.
              </p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  Where a higher figure is better, the score is the figure as a share of the target. A coverage of
                  76% against a target of 95% scores 80.
                </li>
                <li>
                  Where a lower figure is better, the score is 100 at or below the target, and falls as the figure
                  rises above it. A rate of 50 against a target of 25 scores 50.
                </li>
                <li>A score never goes above 100. Beating a target does not earn extra.</li>
              </ul>

              <div className="my-6 overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-y border-zinc-300 font-mono text-[11px] uppercase tracking-[0.1em] text-zinc-500 dark:border-zinc-700">
                      <th scope="col" className="py-2.5 pr-4 font-semibold">Rating</th>
                      <th scope="col" className="py-2.5 pr-4 font-semibold">Score</th>
                      <th scope="col" className="py-2.5 font-semibold">Meaning</th>
                    </tr>
                  </thead>
                  <tbody>
                    {BANDS.map((band) => (
                      <tr key={band.label} className="border-b border-zinc-200 dark:border-zinc-800">
                        <th scope="row" className="py-3 pr-4 font-medium text-zinc-950 dark:text-zinc-50">
                          <span className="inline-flex items-center gap-2.5">
                            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: band.color }} />
                            {band.label}
                          </span>
                        </th>
                        <td className="py-3 pr-4 tabular-nums">{band.range}</td>
                        <td className="py-3">{band.meaning}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <Question q="How are scores combined?">
                <p>
                  A domain&rsquo;s score is the weighted average of its indicators. Domains combine into thematic
                  areas, thematic areas into sectors, and sectors into the state composite. An indicator with no
                  report is left out of the average. It is never counted as zero.
                </p>
              </Question>
              <Question q="How does a figure from facilities become a state figure?">
                <p>
                  Some indicators are collected once for the whole state. Others are collected in each LGA or each
                  facility and combined. Depending on the indicator, combining means taking the average, an average
                  weighted by population, the total, a count of places that meet a condition, or the highest or
                  lowest value. The indicator&rsquo;s page says which.
                </p>
              </Question>
              <Question q="What does “override” mean?">
                <p>
                  Occasionally a statewide figure is entered directly for an indicator that is normally combined
                  from local reports, for example when an official survey supersedes them. That is an override. The
                  combined figure is still shown next to it, with who set the override and why.
                </p>
              </Question>
            </Part>

            <Part id="data" title="Questions about a figure">
              <Question q="Where do the figures come from?">
                <p>
                  They are entered by officers in the responsible ministry, department, agency or Local Government
                  Area, and reviewed by the state&rsquo;s delivery team. Each indicator names the office responsible
                  for it and the source of its target.
                </p>
              </Question>
              <Question q="How current are they?">
                <p>
                  Each indicator has its own reporting rhythm, from daily to yearly, and shows the period its latest
                  figure covers. The home page shows the most recent period across all indicators.
                </p>
              </Question>
              <Question q="The page says the data is temporarily unavailable. What does that mean?">
                <p>
                  The dashboard could not reach its database, so it shows no figures at all rather than risk
                  showing wrong ones. Nothing has been lost. Reload after a few minutes.
                </p>
              </Question>
              <Question q="I think a figure is wrong.">
                <p>
                  Tell us which indicator, which period and, if it applies, which LGA or facility, and what you
                  believe the correct figure is and where it comes from. See <a href="#contact">Contact</a>.
                </p>
              </Question>
              <Question q="Can I reuse the figures?">
                <p>
                  Yes. Download them as a spreadsheet or read them from the API on the{" "}
                  <Link href="/developer">Developers page</Link>. Cite “Abia State Dashboard” and the date you
                  retrieved the figure.
                </p>
              </Question>
            </Part>

            <Part id="officers" title="For reporting officers">
              <p>
                If you report results for a ministry, agency or LGA, you enter them in the Manage console or in the
                phone app. You will see only the indicators and places your account covers.
              </p>
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  <Link href="/login">Sign in</Link> with the email and password the dashboard team gave you.
                </li>
                <li>Choose the sector and office, then who the figure is for: the whole state, an LGA or a facility.</li>
                <li>Choose the reporting period the figure covers.</li>
                <li>Enter the value for each indicator you have data for. Each one saves on its own.</li>
                <li>Attach a photo of the source record as evidence where you can.</li>
              </ol>
              <Question q="I cannot see an indicator I am supposed to report.">
                <p>
                  Indicators appear only at the level they are collected. A facility indicator shows when you choose
                  a facility, not when you choose Statewide. If it is still missing, your account may not cover that
                  office: ask for it to be added.
                </p>
              </Question>
              <Question q="I was told I am not allowed to save a result.">
                <p>
                  Your account covers specific ministries, agencies or LGAs. A result for somewhere else is refused.
                  Ask the dashboard team to check your assignments.
                </p>
              </Question>
              <Question q="I made a mistake.">
                <p>
                  Enter the correct value for the same indicator, period and place. It replaces the earlier one. The
                  dashboard records who last entered each value.
                </p>
              </Question>
              <Question q="Our office already holds this data in another system.">
                <p>
                  It can be sent automatically. Point your technical team to the{" "}
                  <Link href="/developer#publish">Developers page</Link>.
                </p>
              </Question>
              <div className="pt-2">
                <Ticket href="/login">Sign in to Manage</Ticket>
              </div>
            </Part>

            <Part id="app" title="The phone app and offline use">
              <p>
                The dashboard is also available as an app you install from your phone&rsquo;s browser. It keeps the
                latest figures on the phone, so you can read them without a connection.
              </p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  Install it from{" "}
                  <a href={pwaInstallUrl} rel="noopener">
                    {pwaUrlLabel}
                  </a>{" "}
                  and follow the steps for your phone.
                </li>
                <li>Reading works offline. Entering results needs a connection.</li>
                <li>If the app says an update is required, reconnect and let it reload.</li>
              </ul>
            </Part>

            <Part id="access" title="Accounts and access">
              <Question q="How do I get an account?">
                <p>
                  Accounts are for officers who report results and for the delivery team. Your ministry, agency or
                  LGA&rsquo;s desk officer requests one from the dashboard team, naming the offices you report for.
                  The public does not need an account to read the dashboard.
                </p>
              </Question>
              <Question q="I have forgotten my password.">
                <p>
                  Ask the dashboard team to reset it. For your security they will give you a new temporary password
                  directly, not by reply to an unverified request.
                </p>
              </Question>
              <Question q="We want to send results from our own system.">
                <p>
                  Request an API key, saying which office the system reports for and which indicators it will send.
                  The technical details are on the <Link href="/developer">Developers page</Link>.
                </p>
              </Question>
            </Part>

            <Part id="contact" title="Contact">
              {SUPPORT_EMAIL ? (
                <>
                  <p>Write to the dashboard team at:</p>
                  <p className="select-all font-mono text-base text-zinc-950 dark:text-zinc-50">{SUPPORT_EMAIL}</p>
                  <p>
                    Say what you were trying to do, the page you were on, and the indicator, period and place
                    involved. A screenshot helps.
                  </p>
                </>
              ) : (
                <p>
                  Officers: contact your ministry, agency or LGA&rsquo;s desk officer, who will raise it with the
                  dashboard team. When you do, say what you were trying to do, the page you were on, and the
                  indicator, period and place involved.
                </p>
              )}
            </Part>
          </div>
        </div>
      </div>
    </PublicSite>
  );
}
