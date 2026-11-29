import Link from "next/link";
import PolicyPage, { ContactRoute, type PolicySection } from "@/components/public/PolicyPage";

/** Terms of use for the public website, the open data API and staff accounts. */

export const metadata = {
  title: "Terms of use",
  description:
    "The terms for reading the Abia State Dashboard, reusing its figures, using its open data API and signing in as a government officer.",
};

const SECTIONS: PolicySection[] = [
  {
    id: "about",
    title: "About the dashboard",
    body: (
      <>
        <p>
          The Abia State Dashboard is the Government of Abia State&rsquo;s public record of how the state is doing
          against the targets it has set. By using it you agree to these terms. If you do not agree, please do not
          use it.
        </p>
        <p>
          Reading the dashboard, downloading its figures and using its open data API are free and need no account.
        </p>
      </>
    ),
  },
  {
    id: "figures",
    title: "The figures",
    body: (
      <>
        <p>
          Figures are entered by officers in the responsible ministries, departments, agencies and Local Government
          Areas and are updated as they report. Each indicator page shows the period a figure covers and the office
          responsible for it.
        </p>
        <ul>
          <li>Figures can be corrected or revised after they are published.</li>
          <li>&ldquo;Not yet reported&rdquo; means no figure has been received. It is not a result.</li>
          <li>
            The dashboard is published for information. Care is taken to keep it accurate, but it is not guaranteed
            to be complete, current or free of error, and it is not a substitute for an official notice, a formal
            statistical release or professional advice. Check with the responsible office before relying on a figure
            for a decision that matters.
          </li>
        </ul>
        <p>
          If you think a figure is wrong, tell us: see <Link href="/support#data">Questions about a figure</Link>.
        </p>
      </>
    ),
  },
  {
    id: "reuse",
    title: "Reusing the figures",
    body: (
      <>
        <p>You may copy, publish and build on the figures, for any lawful purpose, provided that you:</p>
        <ul>
          <li>cite &ldquo;Abia State Dashboard&rdquo; and the date you retrieved the figure;</li>
          <li>do not present a figure in a way that changes its meaning, or as a different period or place;</li>
          <li>
            do not suggest that the Government of Abia State endorses you, your product or your conclusions.
          </li>
        </ul>
        <p>
          The Seal of the Government of Abia State and the dashboard&rsquo;s name and design are not included in
          this permission.
        </p>
      </>
    ),
  },
  {
    id: "api",
    title: "The open data API",
    body: (
      <>
        <p>
          The API described on the <Link href="/developer">Developers page</Link> is offered so that the figures can
          be reused. Use it considerately: follow the limits and good practice on that page, keep a copy of what you
          have fetched instead of asking for it repeatedly, and do not use it in a way that disrupts the service for
          others. Access that does so may be slowed or blocked.
        </p>
        <p>
          The API can change. It may be unavailable at times, and it returns no figures when the dashboard cannot
          read its database.
        </p>
      </>
    ),
  },
  {
    id: "accounts",
    title: "Accounts for government staff",
    body: (
      <>
        <p>
          Signing in, with a password or with a Microsoft work account, is only for government staff who report
          results and for the team that runs the dashboard. An account is given a role by an administrator; until
          then it can only view. If you have an account:
        </p>
        <ul>
          <li>it is for you alone: do not share it or let anyone else sign in as you;</li>
          <li>
            keep your password and any API key secret, and tell the dashboard team at once if either may be known to
            someone else;
          </li>
          <li>enter only figures you are responsible for reporting, truthfully and from the source records;</li>
          <li>do not attach personal details of members of the public as evidence;</li>
          <li>remember that what you enter is published, and is recorded as entered by you.</li>
        </ul>
        <p>
          An account can be changed, suspended or closed by the dashboard&rsquo;s administrators, for example when
          you change post. If you sign in with Microsoft, your own organisation&rsquo;s rules for that account also
          apply.
        </p>
      </>
    ),
  },
  {
    id: "conduct",
    title: "Using the dashboard fairly",
    body: (
      <>
        <p>You must not:</p>
        <ul>
          <li>
            try to sign in to an account that is not yours, or to reach parts of the dashboard you have not been
            given access to;
          </li>
          <li>interfere with the dashboard, overload it, or try to get round its security;</li>
          <li>use it to send or store anything unlawful or harmful.</li>
        </ul>
      </>
    ),
  },
  {
    id: "assistant",
    title: "The assistant",
    body: (
      <p>
        The dashboard&rsquo;s assistant answers questions from the published figures using an artificial
        intelligence service. Its answers can be wrong or incomplete. Check anything important against the indicator
        pages, which are the record.
      </p>
    ),
  },
  {
    id: "availability",
    title: "Availability and other websites",
    body: (
      <>
        <p>
          The dashboard is provided as it is. It may be changed, interrupted or withdrawn, in whole or in part, and
          may at times show that its data is temporarily unavailable.
        </p>
        <p>
          Where the dashboard links to another website or service, such as a map, that site is run by someone else
          under its own terms.
        </p>
      </>
    ),
  },
  {
    id: "privacy",
    title: "Your information",
    body: (
      <p>
        What the dashboard keeps about readers and signed-in staff is set out in the{" "}
        <Link href="/privacy">privacy statement</Link>.
      </p>
    ),
  },
  {
    id: "changes",
    title: "Changes and contact",
    body: (
      <>
        <p>
          These terms may be updated. The date at the top of the page shows when they last changed, and the version
          on this page is the one that applies.
        </p>
        <ContactRoute about="questions about these terms" />
      </>
    ),
  },
];

export default function TermsPage() {
  return (
    <PolicyPage
      active="terms"
      stamp="Terms"
      title="Terms of use"
      lede="For everyone who reads the dashboard, reuses its figures or its open data API, and for government staff who sign in to report results."
      updated="29 November 2026"
      sections={SECTIONS}
    />
  );
}
