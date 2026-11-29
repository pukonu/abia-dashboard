# Abia State Dashboard MCP server

The dashboard can be added to AI assistants as a **connector**. It speaks the
[Model Context Protocol](https://modelcontextprotocol.io) (MCP), so Claude,
ChatGPT and any other MCP client can look up Abia State's published
performance data — scores, indicators, targets, trends, LGAs, MDAs and
facilities — and cite the dashboard page each figure comes from.

| | |
| --- | --- |
| Endpoint | `https://dashboard.abiaworkspace.com/api/mcp` |
| Transport | Streamable HTTP, stateless (JSON-RPC over `POST`) |
| Authentication | None. Public and read-only, like `/api/snapshot` |
| Version | 1.0.0 — read-only; no tool changes anything |
| Code | `src/app/api/mcp/route.ts` (HTTP), `src/lib/mcp/` (data, queries, tools) |

Connector requirements below were checked against Anthropic's and OpenAI's
documentation on **29 November 2026**. Both change often; re-check the linked
pages before relying on a menu label.

## What it offers

Twelve tools, all annotated `readOnlyHint: true`. Every result carries units,
targets, period labels and the canonical dashboard URL.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `search` | `query` | Up to 20 matches across indicators, sectors, LGAs, MDAs and facilities, as `{results: [{id, title, url}]}` |
| `fetch` | `id` (from `search`) | The full record as `{id, title, text, url, metadata}` |
| `get_state_overview` | `trend_points?` | State composite score, rating band, change, quarterly trend, every sector's score |
| `list_sectors` | — | Sectors with slug, score, rating, indicator counts |
| `get_sector` | `sector` (slug or name) | Score, thematic areas and domains with weights and scores, headline indicators, key facts, MDAs |
| `list_indicators` | `sector?`, `query?`, `collected_at?`, `limit?`, `offset?` | Paged indicator summaries with latest value and score |
| `get_indicator` | `id`, `series_limit?`, `breakdown_limit?` | Definition, unit, direction, target and source, frequency, responsible MDA, time series, latest value and score, LGA or facility breakdown |
| `list_lgas` | — | LGAs with zone, population, composite score, rating |
| `get_lga` | `lga` (id or name), `limit?` | Score, rank, each indicator measured there, facilities |
| `list_mdas` | `sector?` | MDAs with sector, facility count, score |
| `get_mda` | `mda` (id, abbreviation or name), `limit?` | Sector, score, indicators it reports, facilities |
| `explain_scoring` | — | The scoring method: 0–100 against target, direction rules, weighted roll-ups, rating bands 95/70/50, missing data, roll-up methods, overrides |

Record ids used by `search` and `fetch` are `indicator:<id>`, `sector:<slug>`,
`lga:<id>`, `mda:<id>` and `facility:<id>`.

`search` and `fetch` follow the shapes OpenAI documents for ChatGPT deep
research and company knowledge: the result object is returned as
`structuredContent` and again as a JSON string in a single text content item.
Both declare an output schema.

### When the data is unavailable

Scores are computed in the app (`computeDashboard`) from the snapshot
`loadDashboardData()` reads. When the database cannot be read that snapshot is
empty (`available: false`). The MCP server never answers from it: every data
tool then returns a tool error — "The dashboard's data is temporarily
unavailable. Please try again shortly." — so an assistant cannot mistake a
missing database for "no data reported". No figures are ever substituted.
`explain_scoring` still answers, because the method does not depend on data.

### Limits

| | |
| --- | --- |
| Request body | 64 KB |
| Query and id length | 200 characters |
| `search` results | 20 |
| `list_indicators` page | 25 by default, 100 at most |
| Time series points | 24 by default, 120 at most |
| LGA / facility rows | 50 by default, 200 at most |
| Dataset cache | 5 minutes per server instance (re-checked every 15 seconds while the database is unreachable) |

### Daily limits

The connector has no sign-in, so it is protected by daily caps on **tool
calls**. A day runs midnight to midnight Nigerian time (WAT).

| Limit | Default | Setting |
| --- | --- | --- |
| Everyone together | 5,000 calls a day | `MCP_DAILY_CALL_LIMIT` |
| Any one product: Claude, ChatGPT, or everything else | 60% of the total (3,000) | `MCP_DAILY_CLIENT_SHARE` |
| One address calling directly (scripts, Claude Code, API users) | 250 calls a day | `MCP_DAILY_CALL_LIMIT_PER_IP` |

- **Calls are not questions.** One question to an assistant usually takes
  three to six tool calls, so 5,000 calls is roughly 1,000 questions and 250
  roughly 50. The server only ever sees tool calls.
- **What counts**: every `tools/call`. Connecting and listing tools are free.
- **When a limit is reached** the tool returns an error the assistant can
  read out: the limit, that it resets at midnight Nigerian time, and the
  website address. A refused call does not use up anyone else's allowance.
- **There is no per-person limit inside Claude or ChatGPT**, and there cannot
  be without sign-in: those products call from their own servers, a few
  addresses shared by all their users, and send no user identity. They are
  recognised by the addresses Anthropic and OpenAI publish (OpenAI's list is
  fetched daily; `MCP_PLATFORM_CIDRS` adds more) and capped as a product
  instead. Per-person limits need OAuth; see "Next steps".
- **Storage**: table `mcp_usage_daily` (migration `23_mcp_usage`), one row per
  day and counter. Direct callers are stored as a salted hash of their address
  that changes every day; no address is kept. Rows are deleted after 60 days.
- **If the counters cannot be updated** (database down, or migration 23 not
  applied) calls are allowed and the server logs that limits are not being
  enforced. The caps are a courtesy limit on a public read-only service, not a
  security boundary.
- **Client addresses** are taken from `X-Real-IP`, or the last entry of
  `X-Forwarded-For`, as set by the host nginx.

To see today's usage:

```sql
select bucket, calls from mcp_usage_daily
where day = (now() at time zone 'Africa/Lagos')::date and bucket not like 'ip:%'
order by bucket;
```

## What is deliberately not exposed

- **Unpublished indicators and domains**, and every result recorded against
  them. They are removed before scoring, so they affect neither what is
  listed nor any score (`toPublicData` in `src/lib/mcp/context.ts`, using
  `isIndicatorPublic`).
- **Who entered a value** (`entered_by`), **result notes** (`notes`) and
  **override reasons** (`override_note`). A value that overrides a roll-up is
  still marked `source: "override"`, without the person or the reason.
- **Who captured a facility's GPS position**, and GPS accuracy and capture
  time. Facility coordinates themselves are returned.
- **Evidence files** (photos and documents attached to results).
- **Admin-built custom dashboards**, users, roles, subscriptions and API keys.
- **Any write**: no result entry, publishing or configuration.

## Add it to Claude

Source: Anthropic, "Get started with custom connectors using remote MCP"
(<https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp>)
and <https://claude.com/docs/connectors/building>.

Custom connectors work on claude.ai, Claude Desktop and Cowork on Free (one
custom connector), Pro, Max, Team and Enterprise plans. Claude connects from
Anthropic's cloud, not from your computer, so the URL must be public HTTPS on
port 443 — a `localhost` address will not work there.

**Individual account (Free, Pro, Max)**

1. Open **Customize → Connectors** (<https://claude.ai/customize/connectors>).
2. Click **Add**, then **Add custom connector**.
3. Enter a name (for example "Abia State Dashboard") and the URL
   `https://dashboard.abiaworkspace.com/api/mcp`, then **Continue**.
4. Under **Authentication** choose **No sign-in**.
5. Click **Add**.
6. In a chat, press **+ → Connectors** and switch it on.

**Team and Enterprise**: an Owner adds it under **Organization settings →
Connectors → Add → Custom → Web**; each member then connects it from
**Customize → Connectors**.

Claude Desktop uses the same account-level connector; there is no separate
desktop step.

**Claude Code**

```bash
claude mcp add --transport http abia-dashboard https://dashboard.abiaworkspace.com/api/mcp
```

**Claude API** (Messages API MCP connector, beta header
`anthropic-beta: mcp-client-2025-11-20`):

```json
{
  "mcp_servers": [
    { "type": "url", "url": "https://dashboard.abiaworkspace.com/api/mcp", "name": "abia-dashboard" }
  ],
  "tools": [{ "type": "mcp_toolset", "mcp_server_name": "abia-dashboard" }]
}
```

Relevant Claude limits: tool results up to about 150,000 characters, 240
seconds per tool call, tool names up to 64 characters. Directory listing
additionally requires a `title` and `readOnlyHint` on every tool, which this
server already sets.

## Add it to ChatGPT and the OpenAI API

Source: OpenAI, "Connecting custom MCP servers in ChatGPT"
(<https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta>),
<https://developers.openai.com/api/docs/mcp> and
<https://developers.openai.com/api/docs/guides/tools-connectors-mcp>.

OpenAI now calls connectors "plugins". Custom MCP servers are available on
ChatGPT web for Business and Enterprise/Edu workspaces (admins and owners
create and publish them); the help article says Pro users can connect custom
servers for read/fetch use. Mobile is not supported. Developer Mode is no
longer needed.

1. Open **Plugins** (<https://chatgpt.com/plugins>).
2. Select the plus button, then **Add custom MCP server**.
3. Enter a name and description.
4. Under **Connection**, enter `https://dashboard.abiaworkspace.com/api/mcp`.
5. Choose no authentication, read the risk warning and select
   **I understand and want to continue**.
6. Select **Create as a plugin** and review the tools it discovered.
7. Install it, start a new conversation, type `@` and pick the plugin.

After changing tool names, descriptions or schemas, open the connection in
Plugins and select **Refresh** — ChatGPT keeps a frozen snapshot of the tools.

`search` and `fetch` are what deep research and company knowledge use. For
ordinary chat OpenAI's help article says they are no longer required, and the
other tools are usable alongside them because they are marked read-only.

**Responses API**

```bash
curl https://api.openai.com/v1/responses \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  -d '{
    "model": "<model>",
    "tools": [{
      "type": "mcp",
      "server_label": "abia_dashboard",
      "server_description": "Abia State Government public performance dashboard.",
      "server_url": "https://dashboard.abiaworkspace.com/api/mcp",
      "require_approval": "never"
    }],
    "input": "How is Abia State performing on health?"
  }'
```

Without `"require_approval": "never"` the API asks for approval before each
tool call. Add `"allowed_tools": ["search", "fetch"]` to restrict it.

## Test it locally

`yarn dev` serves the endpoint at `http://localhost:7401/api/mcp`. To test
without Next.js (or while another dev server holds the port), run the route
handlers on their own port:

```bash
node_modules/.bin/tsx --env-file=.env src/lib/mcp/local-server.ts
```

That listens on `http://localhost:7411/api/mcp` (`MCP_LOCAL_PORT` changes the
port). Use Node 22 or later: under Node 20 the Supabase client fails to load
outside Next.js and every data tool reports the data as unavailable. Then
point a local client at it:

```bash
claude mcp add --transport http abia-dashboard-local http://localhost:7411/api/mcp
```

```bash
npx @modelcontextprotocol/inspector
```

Claude Code loads MCP servers when a session starts, so open a new session
after adding one. claude.ai and ChatGPT cannot reach `localhost`; they need
the deployed URL.

A quick check from the command line:

```bash
curl -s -X POST http://localhost:7411/api/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## How it is built

- **SDK**: `@modelcontextprotocol/server` 2.x (the current stable line of the
  official TypeScript SDK) with `createMcpHandler`, which serves the
  2026-07-28 protocol revision and, statelessly, clients still on the
  2025 revisions. Schemas are Zod 4.
- **Stateless**: each `POST` gets a fresh server instance, no session ids are
  issued, and `GET` with `Accept: text/event-stream` and `DELETE` answer
  `405`. A plain `GET` (a browser) gets a short JSON description.
- **Responses**: 2026-07-28 clients get a plain JSON body. Clients on the
  2025 revisions get their single reply framed as a short
  `text/event-stream` that closes at once; nothing is held open.
- **CORS**: `Access-Control-Allow-Origin: *`. The data is public and no
  cookies or credentials are involved, so the endpoint does not restrict
  `Origin`. That must change if authentication is added (below).
- **Data flow**: `getContext()` → `loadDashboardData()` → `toPublicData()`
  (publication and privacy filter) → `computeDashboard()`. Each cache miss
  reads the whole dataset, which is why the cache is five minutes: results
  change monthly or weekly and database egress is metered.
  `queries.ts` shapes results; `server.ts` registers the tools.
- **Configuration**: `NEXT_PUBLIC_APP_URL` sets the origin used in result
  URLs (default `https://dashboard.abiaworkspace.com`).

## Next steps

**Protecting the endpoint.** v1 needs no credentials because it returns only
what the public site already shows. To restrict or meter it later:

- *API keys.* Reuse the REST API's key model in `src/lib/api-keys.ts` (being
  added with `/api/v1`) rather than inventing a second one. In
  `src/app/api/mcp/route.ts`, validate the `Authorization: Bearer <key>`
  header before calling `handler.fetch`, and pass the result as
  `handler.fetch(request, { authInfo })` so tools can read it. This suits the
  Claude API, the OpenAI Responses API (`authorization` field) and Claude
  Code (`--header`). It does not suit ChatGPT, which does not accept custom
  API keys, and on claude.ai fixed request headers are a limited beta.
- *OAuth 2.1.* Needed for per-user sign-in from claude.ai and ChatGPT. Both
  expect protected-resource metadata at
  `/.well-known/oauth-protected-resource`, a `401` with
  `WWW-Authenticate: Bearer resource_metadata="…"`, PKCE with S256, and
  either Client ID Metadata Documents or Dynamic Client Registration.
  Callback URLs: `https://claude.ai/api/mcp/auth_callback` and
  `https://chatgpt.com/connector_platform_oauth_redirect`. The SDK exports
  helpers (`requireBearerAuth`, `oauthMetadataResponse`).
- *Origin checks.* Once credentials exist, replace the `*` CORS policy with
  an allow-list and validate `Origin` (`originValidationResponse` in the SDK).
- *Per-person limits.* The daily caps above cannot tell one Claude or
  ChatGPT user from another. With OAuth sign-in, add a counter per signed-in
  identity in `src/lib/mcp/limits.ts` (the `authInfo` passed to the server
  factory identifies the caller) and the "50 questions a person" style of
  limit becomes possible.
- *Burst limiting.* The caps are daily. A per-second limit, if ever needed,
  belongs in the host nginx (`limit_req`).

**Write tools.** A publishing tool (for example submitting a result) must
authenticate with the same API keys as the REST API (`src/lib/api-keys.ts`),
apply the same role checks as Manage, be annotated `readOnlyHint: false` (and
`destructiveHint: true` where it overwrites), and be kept as a separate tool
from every read tool so clients can ask for confirmation.

**Other.** MCP resources and prompts are not implemented; tools cover the
read use cases. Evidence files and custom dashboards could be added as
read-only tools if they are meant to be public.

## Verification status

Verified on 29 November 2026:

- A script drives the real route handlers and tool logic against a fixture
  dataset (80 checks): `initialize`, `tools/list`, every tool, the
  `search`/`fetch` shapes, input limits, HTTP edge cases, the unavailable-data
  error, and — on a doctored copy of the data — that unpublished indicators
  and domains and all staff-only fields are absent from every tool's output.
- Claude Code connected to a local copy of the server and answered questions
  through the tools.
- `next build` compiles the route.
- The daily limits: 36 checks, including the real SQL and the route against a
  throwaway Postgres (caps, product shares, forged headers, the fail-open
  path, and 40 simultaneous calls all being counted).

Not yet verified: a connector added in claude.ai or ChatGPT (both need the
deployed URL), the OpenAI and Anthropic API integrations, the deployed route
on the production host, and real figures — the database was refusing reads
when this was written, so the tools were only exercised on fixture data.
