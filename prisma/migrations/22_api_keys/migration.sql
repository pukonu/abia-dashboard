-- API keys for the publishing API (POST /api/v1/results).
--
-- A key acts on behalf of one Manage user and inherits that user's role and
-- MDA / LGA assignments (manage_user_roles, manage_user_mdas,
-- manage_user_lgas), so a key can write exactly what its user could write in
-- the console. Changing the user's role or assignments changes what the key
-- may do; deleting the user deletes their keys.
--
-- Only a SHA-256 hash of the key is stored. The key itself is shown once, when
-- it is created in Manage → API keys. key_prefix keeps its first characters so
-- a key can be recognised in the list.
--
-- Not exposed through RLS: the webapp reads and writes this table with the
-- service role only. Idempotent.

begin;

create table if not exists api_keys (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  name         text not null,
  key_prefix   text not null,
  key_hash     text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create index if not exists idx_api_keys_user on api_keys (user_id);

alter table api_keys enable row level security;

commit;
