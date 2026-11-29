import Link from "next/link";
import type { ReactNode } from "react";
import PublicSite, { PageOpener, Ticket } from "@/components/public/PublicSite";

/**
 * Developers: how to read the published figures and how to publish results
 * into the dashboard through the API (src/app/api/v1).
 */

export const metadata = {
  title: "Developers",
  description:
    "Read Abia State's published performance figures from the open API, and publish results into the dashboard from your own system.",
};

const ORIGIN = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
const BASE_URL = `${/localhost|127\.0\.0\.1/.test(ORIGIN) || !ORIGIN ? "https://dashboard.abiaworkspace.com" : ORIGIN}/api/v1`;

const SECTIONS = [
  { id: "start", label: "Start here" },
  { id: "read", label: "Read the data" },
  { id: "fields", label: "What the fields mean" },
  { id: "publish", label: "Publish results" },
  { id: "periods", label: "Reporting periods" },
  { id: "levels", label: "Where a result belongs" },
  { id: "errors", label: "Errors" },
  { id: "limits", label: "Limits and good practice" },
  { id: "keys", label: "Getting an API key" },
];

function Code({ children, label }: { children: string; label?: string }) {
  return (
    <figure className="my-5 overflow-hidden rounded-[3px] border border-zinc-800 bg-[#17110f]">
      {label && (
        <figcaption className="border-b border-white/10 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-zinc-400">
          {label}
        </figcaption>
      )}
      <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100">
        <code>{children}</code>
      </pre>
    </figure>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-[3px] bg-zinc-100 px-1.5 py-0.5 font-mono text-[0.86em] text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
      {children}
    </code>
  );
}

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

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="my-5 overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left text-sm">
        <thead>
          <tr className="border-y border-zinc-300 font-mono text-[11px] uppercase tracking-[0.1em] text-zinc-500 dark:border-zinc-700">
            {head.map((cell) => (
              <th key={cell} scope="col" className="py-2.5 pr-4 font-semibold">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-zinc-200 align-top dark:border-zinc-800">
              {row.map((cell, j) => (
                <td key={j} className="py-3 pr-4">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DeveloperPage() {
  return (
    <PublicSite active="developer">
      <PageOpener
        stamp="Developers"
        title="Use the data. Send us yours."
        lede="Two things you can do from your own software: read every published figure on the dashboard, and publish results into it on behalf of a ministry, agency or Local Government Area."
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
            <Part id="start" title="Start here">
              <p>
                The API is plain JSON over HTTPS. Reading needs no account and no key. Publishing needs an API key,
                which the dashboard team issues to a named system.
              </p>
              <Code label="Base URL">{BASE_URL}</Code>
              <p>
                Try it now. This returns the state&rsquo;s composite score and every sector&rsquo;s score:
              </p>
              <Code label="Request">{`curl ${BASE_URL}/sectors`}</Code>
              <p>
                Every response says when it was generated. If the dashboard cannot read its database, the API
                answers <Mono>503</Mono> with the code <Mono>data_unavailable</Mono> and no figures: wait and
                try again, and never treat that answer as &ldquo;nothing reported&rdquo;.
              </p>
            </Part>

            <Part id="read" title="Read the data">
              <p>All read endpoints are public, allow requests from any website, and are cached for about a minute.</p>
              <Table
                head={["Endpoint", "Returns"]}
                rows={[
                  [<Mono key="a">GET /sectors</Mono>, "The state composite score and each sector's score, rating and indicator count."],
                  [
                    <Mono key="b">GET /indicators</Mono>,
                    <>
                      Every published indicator with its latest statewide figure, target and score. Filter with{" "}
                      <Mono>?sector=health</Mono>, <Mono>?level=state|lga|facility</Mono> or <Mono>?q=text</Mono>. Add{" "}
                      <Mono>?format=csv</Mono> for a spreadsheet.
                    </>,
                  ],
                  [<Mono key="c">GET /indicators/{"{id}"}</Mono>, "One indicator with its full time series and, where it is collected locally, the figure for each LGA."],
                  [<Mono key="d">GET /lgas</Mono>, "The Local Government Areas with their ids, population and composite scores."],
                  [<Mono key="e">GET /mdas</Mono>, "Ministries, departments and agencies with their ids and sector."],
                  [
                    <Mono key="f">GET /facilities</Mono>,
                    <>
                      Hospitals, schools and other facilities with their ids. Filter with <Mono>?mda_id=</Mono> or{" "}
                      <Mono>?lga_id=</Mono>.
                    </>,
                  ],
                ]}
              />
              <Code label="Example: one sector's indicators">{`curl "${BASE_URL}/indicators?sector=health"`}</Code>
              <Code label="Response (shortened)">{`{
  "generated_at": "2026-11-29T09:14:02.000Z",
  "latest_period_end": "2026-10-31",
  "count": 42,
  "indicators": [
    {
      "id": "0b6f0c1e-…",
      "name": "Immunisation coverage (Penta-3)",
      "sector": { "slug": "health", "name": "Health" },
      "thematic_area": "Primary Healthcare",
      "domain": "Maternal & Child Health",
      "unit": "%",
      "direction": "higher_is_better",
      "frequency": "monthly",
      "collected_at": "facility",
      "rollup_method": "average",
      "target": { "value": 95, "source": "WHO" },
      "latest": {
        "period": { "label": "Oct 2026", "frequency": "monthly",
                    "start_date": "2026-10-01", "end_date": "2026-10-31" },
        "value": 81.4,
        "nigeria_value": 62,
        "target": 95,
        "score": 85.7,
        "source": "rollup"
      },
      "rating": "Meets expectation",
      "url": "https://dashboard.abiaworkspace.com/indicators/0b6f0c1e-…"
    }
  ]
}`}</Code>
              <p>The values in that example are illustrative. Call the endpoint for the real ones.</p>
            </Part>

            <Part id="fields" title="What the fields mean">
              <Table
                head={["Field", "Meaning"]}
                rows={[
                  [<Mono key="a">direction</Mono>, <><Mono>higher_is_better</Mono> or <Mono>lower_is_better</Mono>. It decides how a figure is scored against its target.</>],
                  [<Mono key="b">frequency</Mono>, "How often the indicator is reported: daily, weekly, monthly, quarterly or yearly."],
                  [<Mono key="c">collected_at</Mono>, <>Where the figure is collected: <Mono>state</Mono> (one statewide figure), <Mono>lga</Mono> (one per LGA) or <Mono>facility</Mono> (one per facility).</>],
                  [<Mono key="d">rollup_method</Mono>, "How LGA or facility figures combine into the statewide one: average, weighted_average, sum, count, max, min, or none."],
                  [<Mono key="e">score</Mono>, "0 to 100: how close the figure is to its target. 100 means the target is met."],
                  [<Mono key="f">rating</Mono>, "Excellent (95+), Meets expectation (70+), Close (50+), Off track (below 50), or Not yet reported."],
                  [<Mono key="g">source</Mono>, <><Mono>entered</Mono>: reported statewide. <Mono>rollup</Mono>: combined from LGA or facility reports. <Mono>override</Mono>: a statewide figure set by hand over a roll-up.</>],
                  [<Mono key="h">nigeria_value</Mono>, "The national figure for comparison, where one was recorded."],
                ]}
              />
              <p>
                The full scoring method is on the <Link href="/support#scores">Support page</Link>.
              </p>
            </Part>

            <Part id="publish" title="Publish results">
              <p>
                Send results with one request. Each result names an indicator, the period it covers and the value.
                Sending the same indicator, period and place again replaces the earlier value, so a failed job can
                safely be run again.
              </p>
              <Code label="Request">{`curl -X POST ${BASE_URL}/results \\
  -H "Authorization: Bearer $ABIA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "results": [
      {
        "indicator_id": "0b6f0c1e-…",
        "period": "2026-10",
        "value": 81.4,
        "facility_id": "5e2a9d77-…",
        "notes": "From the October DHIS2 export"
      }
    ]
  }'`}</Code>
              <Table
                head={["Field", "Required", "Meaning"]}
                rows={[
                  [<Mono key="a">indicator_id</Mono>, "Yes", <>From <Mono>GET /indicators</Mono>.</>],
                  [<Mono key="b">period</Mono>, "Yes", <>The period the value covers. See <a href="#periods">Reporting periods</a>.</>],
                  [<Mono key="c">value</Mono>, "Yes", "A number. Percentages must be between 0 and 100. Score-type indicators accept only their configured option values."],
                  [<Mono key="d">facility_id</Mono>, "For facility indicators", <>From <Mono>GET /facilities</Mono>.</>],
                  [<Mono key="e">lga_id</Mono>, "For LGA indicators", <>From <Mono>GET /lgas</Mono>.</>],
                  [<Mono key="f">nigeria_value</Mono>, "No", "The national comparison figure, for statewide results."],
                  [<Mono key="g">notes</Mono>, "No", "Context for the dashboard team. Not shown to the public."],
                  [<Mono key="h">override_reason</Mono>, "Sometimes", <>Needed when you send a statewide value for an indicator that is normally combined from LGA or facility reports. See <a href="#levels">Where a result belongs</a>.</>],
                ]}
              />
              <Code label="Response">{`{
  "dry_run": false,
  "received": 2,
  "saved": 1,
  "rejected": 1,
  "results": [
    { "index": 0, "status": "saved", "indicator_id": "0b6f0c1e-…",
      "period": { "label": "Oct 2026", "start_date": "2026-10-01", "end_date": "2026-10-31" },
      "result_id": "c41d…" },
    { "index": 1, "status": "rejected", "code": "wrong_location",
      "message": "Skilled birth attendance is collected per facility, not per LGA." }
  ]
}`}</Code>
              <p>
                Each result is accepted or rejected on its own, and <Mono>index</Mono> is its position in the array
                you sent. The status is <Mono>200</Mono> when at least one result was accepted and{" "}
                <Mono>422</Mono> when none was.
              </p>
              <p>
                <strong className="font-semibold text-zinc-950 dark:text-zinc-50">Check before you send.</strong>{" "}
                Add <Mono>?dry_run=true</Mono> to run every check and save nothing. Use it while you build.
              </p>
            </Part>

            <Part id="periods" title="Reporting periods">
              <p>
                You give a date; the dashboard files the value under the right period for that indicator. A monthly
                indicator sent with <Mono>2026-10-15</Mono> is filed under October 2026; a quarterly one under Q4
                2026. You cannot file a value under the wrong kind of period.
              </p>
              <Table
                head={["You send", "Read as"]}
                rows={[
                  [<Mono key="a">2026-10-15</Mono>, "The period that contains 15 October 2026"],
                  [<Mono key="b">2026-10</Mono>, "The period that contains 1 October 2026"],
                  [<Mono key="c">2026-Q4</Mono>, "The period that contains 1 October 2026"],
                  [<Mono key="d">2026</Mono>, "The period that contains 1 January 2026"],
                ]}
              />
              <p>Weekly periods run Monday to Sunday. The response tells you the period each value was filed under.</p>
            </Part>

            <Part id="levels" title="Where a result belongs">
              <p>
                Every indicator is collected at one level, shown as <Mono>collected_at</Mono>. A result has to be
                sent at that level.
              </p>
              <Table
                head={["collected_at", "Send"]}
                rows={[
                  [<Mono key="a">state</Mono>, <>No <Mono>lga_id</Mono> and no <Mono>facility_id</Mono>.</>],
                  [<Mono key="b">lga</Mono>, <>An <Mono>lga_id</Mono>. The statewide figure is combined from the LGA values.</>],
                  [<Mono key="c">facility</Mono>, <>A <Mono>facility_id</Mono>. LGA and statewide figures are combined from the facility values.</>],
                ]}
              />
              <p>
                For an LGA or facility indicator you can still send a statewide value, but it is treated as an
                override of the combined figure and must carry an <Mono>override_reason</Mono>. The combined figure
                is still calculated and shown beside it, and reports mark the override with who set it and why.
              </p>
            </Part>

            <Part id="errors" title="Errors">
              <p>A request that fails as a whole returns one error:</p>
              <Code>{`{ "error": { "code": "invalid_api_key", "message": "This is not a valid API key." } }`}</Code>
              <Table
                head={["Status", "Code", "What to do"]}
                rows={[
                  ["400", <Mono key="a">invalid_body</Mono>, <>Send a JSON object with a <Mono>results</Mono> array.</>],
                  ["401", <><Mono>missing_api_key</Mono>, <Mono>invalid_api_key</Mono>, <Mono>revoked_api_key</Mono></>, "Check the Authorization header, or ask for a new key."],
                  ["403", <Mono key="c">not_allowed</Mono>, "The account behind the key is view-only."],
                  ["413", <Mono key="d">too_many_results</Mono>, "Split the request. The limit is 200 results."],
                  ["422", "—", <>Every result was rejected. Read each one&rsquo;s <Mono>code</Mono> and <Mono>message</Mono>.</>],
                  ["503", <Mono key="f">publishing_not_enabled</Mono>, "Publishing is not switched on yet. Contact the dashboard team."],
                ]}
              />
              <p>Codes on a single rejected result:</p>
              <Table
                head={["Code", "Meaning"]}
                rows={[
                  [<Mono key="a">unknown_indicator</Mono>, "The indicator id does not exist."],
                  [<><Mono>unknown_facility</Mono>, <Mono>unknown_lga</Mono></>, "The place id does not exist."],
                  [<Mono key="c">invalid_period</Mono>, "The period is not in one of the accepted forms."],
                  [<Mono key="d">invalid_value</Mono>, "The value is not a number, or is outside what the indicator allows."],
                  [<Mono key="e">wrong_location</Mono>, "The result was sent at the wrong level, or a statewide override has no reason."],
                  [<Mono key="f">not_allowed</Mono>, "Your key may not publish for this indicator at this place."],
                  [<Mono key="g">server_error</Mono>, "Something failed on our side. Send that result again."],
                ]}
              />
            </Part>

            <Part id="limits" title="Limits and good practice">
              <ul className="list-disc space-y-2 pl-5">
                <li>At most 200 results in one request. Send larger loads as several requests, one after another.</li>
                <li>Read endpoints are cached for about a minute, so a value you publish can take that long to appear in them.</li>
                <li>Fetch the id lists (<Mono>/indicators</Mono>, <Mono>/lgas</Mono>, <Mono>/facilities</Mono>) once per run, not once per result.</li>
                <li>Keep the API key on a server. Never put it in a web page, a mobile app or a public repository.</li>
                <li>A key can publish only what its account is allowed to: an MDA&rsquo;s key for that MDA&rsquo;s facilities and indicators, an LGA&rsquo;s key for that LGA.</li>
                <li>Evidence photos cannot be sent through the API yet. Attach them in the Manage console or the phone app.</li>
              </ul>
            </Part>

            <Part id="keys" title="Getting an API key">
              <p>
                Keys are issued by the dashboard team to a named system, for example an MDA&rsquo;s records system.
                Ask through the <Link href="/support#access">Support page</Link> and say which ministry, agency or
                LGA the system reports for and which indicators it will send.
              </p>
              <p>
                If you are a dashboard administrator, issue keys in <Link href="/manage/api-keys">Manage → API keys</Link>.
                The key is shown once. If it is lost or exposed, revoke it there and issue a new one.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Ticket href="/support#access">Request access</Ticket>
                <Ticket href="/api/v1" tone="outline" external>
                  Open the API index
                </Ticket>
              </div>
            </Part>
          </div>
        </div>
      </div>
    </PublicSite>
  );
}
