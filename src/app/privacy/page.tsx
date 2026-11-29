import Link from "next/link";
import PolicyPage, { ContactRoute, type PolicySection } from "@/components/public/PolicyPage";

/**
 * Privacy statement. Every statement here describes what the code does:
 * change this page when the app starts or stops keeping something.
 */

export const metadata = {
  title: "Privacy",
  description:
    "What the Abia State Dashboard keeps about the people who read it and the government staff who sign in to it, where it is held and who to ask about it.",
};

const SECTIONS: PolicySection[] = [
  {
    id: "summary",
    title: "In short",
    body: (
      <>
        <p>
          The Abia State Dashboard is the Government of Abia State&rsquo;s public record of how the state is doing
          against its targets. It publishes figures about services and places, not about individual people.
        </p>
        <ul>
          <li>You can read every public page, download the figures and use the open data API without an account.</li>
          <li>The dashboard does not use advertising or analytics trackers.</li>
          <li>
            Signing in is for government staff who enter and manage the figures. This page explains what is kept
            about them.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "visitors",
    title: "If you only read the dashboard",
    body: (
      <>
        <p>The dashboard does not ask who you are and does not keep a profile of you.</p>
        <ul>
          <li>
            <strong>Your colour theme.</strong> If you switch between light and dark, the choice is saved in your
            own browser so the page remembers it. It is not sent to the dashboard.
          </li>
          <li>
            <strong>Technical records.</strong> As with any website, the services that host the dashboard receive
            the technical details of each request, such as your IP address, browser type and the page asked for, in
            order to deliver the page and keep the service secure.
          </li>
          <li>
            <strong>Maps.</strong> Facility pages draw their map from OpenStreetMap. When you open one, your browser
            fetches the map directly from OpenStreetMap&rsquo;s servers, which receive your IP address as any
            website would.
          </li>
          <li>
            <strong>The assistant.</strong> If you ask the dashboard&rsquo;s assistant a question, your question and
            the recent messages of that conversation are sent, together with published dashboard figures, to
            Google&rsquo;s Gemini service to write the answer. The dashboard does not attach your name or account to
            the question and does not store the conversation. Do not type personal information into it.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "digest",
    title: "If you subscribe to the weekly digest",
    body: (
      <>
        <p>
          The <Link href="/subscribe">weekly email digest</Link> keeps the email address you give, your name if you
          choose to give one, and the dates you subscribed and were last sent a digest. They are used only to send
          you the digest, which is delivered through the email service Amazon SES (Amazon Web Services).
        </p>
        <p>
          Every digest has an unsubscribe link. Once you unsubscribe, no further digests are sent to that address.
        </p>
      </>
    ),
  },
  {
    id: "staff",
    title: "If you sign in",
    body: (
      <>
        <p>
          Accounts are for government staff who report results and for the team that runs the dashboard. An account
          holds:
        </p>
        <ul>
          <li>your work email address, and your name where one is on the account;</li>
          <li>
            your role in the dashboard and the ministries, departments, agencies or Local Government Areas you are
            assigned to;
          </li>
          <li>when the account was created and when you last signed in;</li>
          <li>if you sign in with a password, the password in a protected (hashed) form that cannot be read back.</li>
        </ul>
        <p>
          <strong>Signing in with Microsoft.</strong> If you choose Sign in with Microsoft, you sign in on
          Microsoft&rsquo;s own page and the dashboard never sees your Microsoft password. Microsoft tells the
          dashboard your name, your email address and the identifiers it issues for your account and your
          organisation. The dashboard uses them to check that you are allowed to sign in and keeps them with your
          account so it can recognise you next time. It asks Microsoft for nothing else: it does not read your
          mail, files, calendar or contacts.
        </p>
        <p>
          <strong>What you enter.</strong> When you enter or correct a figure, the dashboard records your name or
          email address with it as the person who entered it, and this can be shown beside the figure on its public
          page. Photographs or documents you attach as evidence are stored with the result and can be opened by
          anyone who has their address, so do not include personal details of members of the public in them. If you
          record a facility&rsquo;s location, your name or email address is recorded with it. If you create an API
          key, the key&rsquo;s name and when it was last used are kept against your account.
        </p>
      </>
    ),
  },
  {
    id: "cookies",
    title: "Cookies",
    body: (
      <>
        <p>The dashboard sets cookies only for signing in. If you never sign in, it sets none.</p>
        <ul>
          <li>
            <strong>Session cookies.</strong> Set when you sign in, so the dashboard knows it is you on each page.
            Removed when you sign out.
          </li>
          <li>
            <strong>A sign-in attempt cookie.</strong> Set for up to ten minutes while you are sent to Microsoft and
            back, so the dashboard can confirm that the reply belongs to your browser. Removed as soon as you return.
          </li>
        </ul>
        <p>There are no advertising, analytics or tracking cookies.</p>
      </>
    ),
  },
  {
    id: "where",
    title: "Where information is held",
    body: (
      <>
        <p>The dashboard is run for the Government of Abia State using these services:</p>
        <ul>
          <li>
            <strong>Supabase</strong> holds the database, the accounts and the evidence files.
          </li>
          <li>
            <strong>Amazon Web Services (AWS Amplify)</strong> hosts the website.
          </li>
          <li>
            <strong>Amazon Simple Email Service (Amazon SES)</strong> delivers the weekly digest emails.
          </li>
          <li>
            <strong>Google Gemini</strong> writes the assistant&rsquo;s answers.
          </li>
          <li>
            <strong>Microsoft</strong> confirms who you are if you sign in with Microsoft.
          </li>
          <li>
            <strong>OpenStreetMap</strong> supplies the maps on facility pages.
          </li>
        </ul>
        <p>
          Each receives only what it needs for that job. The dashboard does not sell information about anyone or
          share it for advertising.
        </p>
      </>
    ),
  },
  {
    id: "choices",
    title: "Seeing, correcting or removing your information",
    body: (
      <>
        <ul>
          <li>To stop the weekly digest, use the unsubscribe link in any digest email.</li>
          <li>
            If you have an account and want to know what it holds, to correct it, or to have it closed, ask the
            dashboard team. Figures you entered stay on the public record after an account is closed, because they
            are part of the state&rsquo;s reporting.
          </li>
        </ul>
        <ContactRoute about="any question about this statement or about your information" />
      </>
    ),
  },
  {
    id: "changes",
    title: "Changes to this statement",
    body: (
      <p>
        When the dashboard starts or stops keeping something, this page is updated and the date at the top changes.
        See also the <Link href="/terms">terms of use</Link>.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <PolicyPage
      active="privacy"
      stamp="Privacy"
      title="Privacy statement"
      lede="What the dashboard keeps about the people who read it and the government staff who sign in to it, and what it does not."
      updated="29 November 2026"
      sections={SECTIONS}
    />
  );
}
