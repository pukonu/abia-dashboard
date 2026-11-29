-- Daily usage counters for the public MCP connector (/api/mcp).
--
-- The connector needs no sign-in, so it is protected by daily caps on tool
-- calls instead: one for everyone together, one per product (Claude, ChatGPT,
-- everything else) and one per address for callers that reach it directly.
-- Each tool call adds 1 to the counters it belongs to; see src/lib/mcp/limits.ts.
--
-- bucket is one of:
--   total             every tool call that day
--   client:<product>  claude | chatgpt | other
--   ip:<hash>         a direct caller. The hash is a salted SHA-256 of the
--                     address and the day, cut short: no address is stored and
--                     the same caller hashes differently every day.
--
-- day is the calendar day in Nigeria (Africa/Lagos). Rows older than 60 days
-- are deleted by the app.
--
-- Not exposed through RLS: the webapp reads and writes this table from the
-- server only. Idempotent.

begin;

create table if not exists mcp_usage_daily (
  day    date    not null,
  bucket text    not null,
  calls  integer not null default 0,
  primary key (day, bucket)
);

alter table mcp_usage_daily enable row level security;

commit;
