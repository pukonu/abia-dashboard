# Abia State Dashboard

Abia State Dashboard is a mobile-first executive performance dashboard for the
Government of Abia State. It aggregates sector performance into a single
statewide view, supports drill-down by sector, MDA, LGA, entity and indicator,
and reads from a Supabase (Postgres) backend, its only source of data.

The app is built with Next.js App Router, React 19, TypeScript, Tailwind CSS 4,
Supabase and Prisma migrations.

## What the app does

The dashboard is designed to answer a simple question: how is the state
performing against official targets?

It models data as:

```text
Sector -> MDA -> Entity (located in an LGA)
Sector -> Thematic Area -> Domain -> Indicator
Indicator x Time Period -> Result (+ optional evidence images)
```

Each result can store:

- `abia_value`: the primary value being reported
- `nigeria_value`: an optional national comparison
- `target_value`: an optional period-specific override for the indicator target
- `notes`: free-form context
- evidence images stored in Supabase Storage

Those results are normalized into a `0-100` score and rolled up into composite
scores for:

- State
- Sector
- MDA
- LGA
- Entity
- Individual indicator trends

## Key features

- Executive overview page with a composite state score, trend chart, sector
  summary and attention list
- Sector, LGA, MDA, entity and indicator drill-down pages
- Backed by Supabase Postgres, with an honest "data temporarily unavailable"
  state (never invented figures) when the database cannot be read
- Result entry forms and CSV bulk upload
- Evidence image upload for result records
- PDF report generation for state, sector and LGA views
- Responsive app shell with desktop sidebar and mobile bottom navigation

## Routes

### Dashboard routes

- `/` - statewide overview
- `/sectors` - sector comparison view
- `/sectors/[slug]` - sector drill-down
- `/lgas` - LGA ranking and filtering
- `/lgas/[id]` - LGA detail
- `/mdas` - MDA list
- `/mdas/[id]` - MDA detail
- `/indicators` - indicator list and sector filtering
- `/indicators/[id]` - indicator detail and trend view
- `/entities/[id]` - entity detail

### Management routes

- `/manage` - management hub for datasets and data entry
- `/manage/results` - single-result entry and CSV upload
- `/manage/[dataset]` - dataset configuration pages for sectors, LGAs, MDAs,
  entities, thematic areas, domains, indicators and time periods
- `/login` - sign-in page (email and password, or Sign in with Microsoft)
- `/auth/callback` - where Microsoft sends people back after sign-in; not opened directly

### API routes

- `GET /api/csv-template` - download a prefilled CSV template
- `GET /api/reports/state` - state PDF report
- `GET /api/reports/sector/[slug]` - sector PDF report
- `GET /api/reports/lga/[id]` - LGA PDF report

## Data source

The database is the only source of data. The app reads from Supabase using the
public client keys and performs writes through server actions using the
service role key. There is no demo dataset and no demo/live switch.

If the database cannot be read (not configured, down or restricted), the app
shows "The dashboard's data is temporarily unavailable. Please try again
shortly." instead of any figures, the open data API under `/api/v1` answers
`503 data_unavailable`, and `/api/snapshot` answers `503` so the phone apps
keep their last synced copy. A reachable but empty database shows the normal
empty states.

## Scoring model

Indicators are normalized against target values:

- `higher_is_better`: `score = 100 * value / target`, capped at `100`
- `lower_is_better`: `score = 100` when `value <= target`, otherwise
  `100 * target / value`

Roll-ups are weighted means across indicators, domains and thematic areas.
Missing indicators are skipped (not counted as zero) and shown in neutral
grey as "Not yet reported".

Rating bands:

- `>= 95` Excellent
- `>= 70` Meets expectation
- `>= 50` Close
- `< 50` Off track

### Indicator collection levels

Each indicator says where its data is collected (Manage → Indicators):

| Collected at | Entry | Statewide figure |
| --- | --- | --- |
| **State** | one statewide value per period | the entered value |
| **LGA** | one return per LGA per period | rolled up from the LGA returns |
| **Facility** | one record per facility per period | rolled up from the facility records (via LGAs) |

LGA and facility indicators choose a **roll-up method**: Average,
Population-weighted average (LGA values weighted by LGA population), Sum,
Count (records meeting a condition — a threshold or qualifying score
values), Ceil (highest), Floor (lowest), or Don't roll up (facility/LGA
pages only). Sum and Count targets scale to LGAs by population unless an
LGA target is set; facility scores use the facility target (or the
statewide target for rates).

**Manual overrides.** A statewide value entered for an LGA- or
facility-collected indicator overrides the roll-up for its period and must
carry a reason. The roll-up is still computed and shown alongside. Apps
badge overridden figures, and PDF reports and slides mark them `†` with
who entered them, when and why (`*` marks rolled-up figures). Clear an
override from Manage → Results → Active overrides.

Roll-ups are computed when dashboards load (`src/lib/scoring.ts`, shared
with the PWA and native app via `indicator-collection.ts`), so changing an
indicator's level, method or targets takes effect immediately. `yarn
check:rollups` runs the roll-up regression checks.

LGA scores are the weighted mean of the LGA returns and facility roll-ups
measured in each LGA.

**LGA map.** The LGAs page shows a map of Abia's 17 LGAs coloured by composite score; select an LGA to open its dashboard (LGA pages show a locator). Boundaries are bundled from geoBoundaries (CC BY 4.0) in `src/lib/abia-lga-geo.ts`; `src/lib/lga-map.ts` (shared with the PWA and native app) projects them and matches names to the dashboard's LGAs.

## Tech stack

- Next.js 16 with App Router
- React 19
- TypeScript
- Tailwind CSS 4
- Supabase (`@supabase/supabase-js`)
- Prisma 7 for schema management and migrations
- Recharts for charts
- `@react-pdf/renderer` for PDF exports

## Getting started

### Requirements

- Node.js 20 recommended
- Yarn via Corepack
- A Supabase project (the app has no data without one)

### Install and run

```bash
corepack enable
yarn install
yarn dev
```

Open [http://localhost:7401](http://localhost:7401).

Without database credentials in `.env` the app starts but shows the "data
temporarily unavailable" state on every page.

## Environment variables

Copy `.env.example` to `.env` and fill in the values from your Supabase
project:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL used by the client |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public/publishable Supabase key for reads |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase key for writes and storage uploads |
| `DATABASE_URL` | Pooled Postgres connection for Prisma-compatible runtime access |
| `DIRECT_URL` | Direct Postgres connection for Prisma migrations |
| `NEXT_PUBLIC_EVIDENCE_BUCKET` | Supabase Storage bucket for evidence images |
| `MICROSOFT_SSO_TENANT_ID` | Microsoft tenant allowed to use Sign in with Microsoft |
| `MICROSOFT_SSO_CLIENT_ID` | Client ID of the Entra app registration |
| `MICROSOFT_SSO_CLIENT_SECRET` | Server-only client secret of the Entra app registration |
| `MICROSOFT_SSO_ALLOWED_DOMAINS` | Optional comma-separated email domains allowed through Microsoft sign-in |

Notes:

- `NEXT_PUBLIC_SUPABASE_ANON_KEY` maps to the Supabase publishable or anon key.
- `SUPABASE_SERVICE_ROLE_KEY` maps to the Supabase secret or service-role key.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` to the browser.

## Going live with Supabase

1. Create a Supabase project.
2. Copy `.env.example` to `.env` and fill in the API and database values.
3. Apply the schema:

   ```bash
   yarn db:deploy
   ```

4. Restart the app. Sectors, MDAs, indicators and results are then entered
   through `/manage`.

The Prisma schema of record lives at `prisma/schema.prisma`. A plain-SQL
reference copy is kept at `supabase/schema.sql`.

## Signing in

`/login` is the sign-in page for the Manage console. Sessions are Supabase
Auth sessions held in a server-side cookie, and there are two ways in:

- **Email and password.** Accounts are created by a Super Admin under
  Manage → Users. This always works and is the fallback if Microsoft sign-in
  is unavailable.
- **Sign in with Microsoft** (Office 365 / Microsoft Entra ID work accounts).
  The button appears once the tenant ID, client ID and client secret are all
  set (see below).

What an account may do is decided by its role in `manage_user_roles`, not by
how it signed in. **A person who signs in with Microsoft for the first time
gets no role**: they are a view-only Guest, the same as any account without a
role, until a Super Admin opens Manage → Users, finds them (the row reads
"Signs in with Microsoft") and saves a role. No role is ever granted
automatically.

If a Super Admin has already created a password account for someone, and that
person later signs in with Microsoft using the same email address, Supabase
links the two: it is one account with one role.

### How Microsoft sign-in works

The dashboard talks to Microsoft itself, so Microsoft sends people back to the
dashboard's own address, never to a Supabase address:

1. `/login` sends the browser to the tenant's Microsoft sign-in page
   (authorization-code flow with PKCE, a state value and a nonce, kept for ten
   minutes in an httpOnly cookie).
2. Microsoft returns to `/auth/callback` on the dashboard with a one-time code.
3. The server checks the state, then exchanges the code with Microsoft for an
   ID token, using the client secret. The secret and the tokens stay on the
   server and are never logged.
4. The server checks the ID token: it must be for this app, issued by the
   configured tenant, answer this browser's nonce, be unexpired and carry an
   email address (in an allowed domain, if domains are configured).
5. Only then is the ID token handed to Supabase (`signInWithIdToken`), which
   verifies Microsoft's signature and creates the session.

An account that fails step 3 or 4 never gets a session or a user record.

### Who may sign in with Microsoft

Only accounts of one Microsoft tenant:

1. Microsoft: the Entra app registration is single-tenant and the dashboard
   sends people to that tenant's sign-in page only.
2. This app: `/auth/callback` requires the ID token's issuer and `tid` claim to
   be `MICROSOFT_SSO_TENANT_ID`. This is the check that counts; Supabase on its
   own accepts a Microsoft ID token from any tenant as long as it was issued
   for the configured client ID.
3. Optionally, `MICROSOFT_SSO_ALLOWED_DOMAINS` limits the email domain as
   well. Microsoft does not treat the email address as a security boundary, so
   this is a convenience on top of the tenant rule, not a replacement for it.

### Setting up Microsoft sign-in

Steps 1 to 3 can only be done by the owner: they need an administrator of the
government's Microsoft 365, an owner of the Supabase project and access to the
AWS Amplify console, and they involve a secret that must not be shared.

**1. Register the app in Microsoft Entra** (owner; entra.microsoft.com →
Identity → Applications → App registrations → New registration)

- Name: `Abia State Dashboard`.
- Supported account types: **Accounts in this organizational directory only
  (single tenant)**.
- Redirect URI: platform **Web**, value
  `https://dashboard.abiaworkspace.com/auth/callback`
- After it is created, open Authentication and add a second Web redirect URI
  for local development: `http://localhost:7401/auth/callback`. (Microsoft
  allows `http` only for `localhost`.) Leave the implicit-grant boxes
  ("Access tokens", "ID tokens") unticked.
- From the Overview page copy the **Application (client) ID** and the
  **Directory (tenant) ID**.
- Certificates & secrets → New client secret. Copy the secret's **Value**
  (not the Secret ID) straight away; it is shown once. Note the expiry date:
  Microsoft sign-in stops working when the secret expires, until a new one is
  put into Amplify.
- API permissions: the Microsoft Graph delegated permissions `openid`,
  `email` and `profile` are all that is needed (Add a permission → Microsoft
  Graph → Delegated permissions → OpenId permissions). If the tenant requires
  it, click **Grant admin consent**.
- Recommended: Token configuration → Add optional claim → ID → tick `email`.
  Supabase needs an email address in the ID token. The `email` permission
  normally provides it; staff whose Microsoft account has no mailbox address
  will be told so on `/login`.

**2. Switch on the provider in Supabase** (owner; Dashboard → Authentication
→ Sign In / Providers → Azure)

Supabase still has to know the app so it can verify the ID token:

- Enable the Azure provider.
- Application (client) ID: the client ID from step 1. It must be exactly the
  same value as `MICROSOFT_SSO_CLIENT_ID`, or Supabase refuses the token.
- Secret Value: the dashboard form asks for one; enter the client secret's
  Value. Supabase does not use it for this flow.
- Azure Tenant URL: `https://login.microsoftonline.com/<tenant-id>`.

Nothing needs adding to Supabase's redirect allow-list, and the Supabase
address (`https://<project-ref>.supabase.co/auth/v1/callback`) must **not** be
registered in Entra.

**3. Give the app its settings** (owner; AWS Amplify → Hosting → Environment
variables for production, `.env` locally), then redeploy. `amplify.yml` copies
them into the server runtime. All are server-only; none is sent to the
browser.

| Variable | Value |
| --- | --- |
| `MICROSOFT_SSO_TENANT_ID` | Directory (tenant) ID from step 1. Required. |
| `MICROSOFT_SSO_CLIENT_ID` | Application (client) ID from step 1. Required. |
| `MICROSOFT_SSO_CLIENT_SECRET` | The client secret's Value from step 1. Required. Treat it like a password. |
| `MICROSOFT_SSO_ALLOWED_DOMAINS` | Optional. Comma-separated email domains allowed in, e.g. `abiastate.gov.ng`. Empty means any address in the tenant. |

If any required value is missing or malformed the Microsoft button is not
shown and password sign-in carries on as before.

**4. Check it**

Open `/login`, choose Sign in with Microsoft and sign in with a work account.
The first time you should land back on `/login` with "You are signed in" and a
note that no role has been assigned. Sign in with the password Super Admin
account, give the new account a role under Manage → Users, then sign in with
Microsoft again: it should open `/manage`.

Messages you may see on `/login`:

| Message | Meaning |
| --- | --- |
| "Microsoft sign-in is not switched on yet" | The Azure provider is disabled in Supabase (step 2). |
| "The sign-in service could not be reached" | Supabase Auth did not answer, for example while the project is paused or restricted. |
| "Microsoft sign-in was cancelled…" | The person closed the Microsoft prompt, or the tenant refused consent. |
| "That Microsoft account is not part of the Abia State Government organisation" | The account belongs to another tenant than `MICROSOFT_SSO_TENANT_ID`. |
| "Accounts at … are not allowed to sign in here" | The email domain is not in `MICROSOFT_SSO_ALLOWED_DOMAINS`. |
| "Your Microsoft account has no email address on it…" | The ID token carried no `email` claim (step 1, optional claim; or the account has no mailbox). |
| "…does not belong to this browser session" | The state or nonce did not match: the link was opened in another browser, or replayed. Start again. |
| "…did not complete, or took longer than ten minutes" | The attempt's cookie expired or was missing. Start again. |
| "Microsoft did not accept this site's sign-in credentials…" | `MICROSOFT_SSO_CLIENT_SECRET` is wrong or has expired (step 1, new secret; step 3). |
| "…not fully set up (the client ID in Supabase does not match)" | The client ID in Supabase differs from `MICROSOFT_SSO_CLIENT_ID` (step 2). |

If Microsoft itself shows an error page saying the redirect URI does not match
(AADSTS50011), the address the dashboard is being opened at is not one of the
two redirect URIs registered in step 1.

Signing out of the dashboard does not sign the person out of Microsoft. The
Microsoft account picker is shown on every sign-in so that people sharing a
computer can choose their own account.

## Data entry and admin workflows

### Dataset configuration

Use `/manage` and `/manage/[dataset]` to create and delete records for:

- sectors
- LGAs
- MDAs
- entities
- thematic areas
- domains
- indicators
- time periods

### Result entry

Use `/manage/results` to:

- add or update a single result
- attach optional evidence images
- bulk import results from CSV

The CSV template endpoint can generate both state-level and entity-level import
templates. Blank `abia_value` rows are skipped, and existing matching results
are updated.

Management forms are disabled while the database cannot be read.

## Reports

The app can render PDF "state of things" reports for:

- state
- sector
- LGA

Download actions are exposed from the relevant pages and backed by server-side
API routes.

## Database model

The Supabase database includes the following main tables:

- `sectors`
- `lgas`
- `mdas`
- `entities`
- `thematic_areas`
- `domains`
- `indicators`
- `time_periods`
- `results`
- `result_evidence`

Prisma is currently used as the migration and schema tool. Runtime reads and
writes are handled through Supabase clients rather than Prisma Client.

## Scripts

| Script | Description |
| --- | --- |
| `yarn dev` | Start the development server on port 7401 |
| `yarn build` | Build the app |
| `yarn start` | Start the production server on port 7401 |
| `yarn lint` | Run ESLint |
| `yarn db:migrate` | Create and apply a Prisma development migration |
| `yarn db:deploy` | Apply committed Prisma migrations |
| `yarn db:push` | Push schema changes without creating a migration |

## Project structure

```text
prisma/               Prisma schema and migrations
scripts/              Utility scripts
supabase/             SQL schema reference
src/app/              App Router pages and API routes
src/components/       Layout, charts, forms and score UI
src/lib/              Data loading, scoring, reports and helpers
```

## Current limitations

- live-mode writes rely on the presence of `SUPABASE_SERVICE_ROLE_KEY`
- dataset management currently supports create and delete flows, but not full
  edit/update flows for every config record
- there is no `/entities` index page yet
- PDF exports currently exist for state, sector and LGA views only
- there are no automated tests in the repository yet

## Access control

`/manage` requires a signed-in account (see [Signing in](#signing-in)) and
every Manage page and server action checks the account's role in
`manage_user_roles`. Accounts without a role are view-only Guests.
