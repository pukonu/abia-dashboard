-- The app's own accounts and sessions, replacing Supabase Auth.
--
-- Until now sign-in went through Supabase, and the database carried what
-- Supabase needed: accounts in auth.users, row level security policies for the
-- phone apps (which wrote straight to the database with the signed-in user's
-- token), a trigger stamping who entered a result, and can_write_result().
--
-- From here the webapp is the only client of the database. It signs people in
-- itself (app_users, app_sessions), checks every write in its own code
-- (src/lib/manage-access.ts) and serves the phone apps through its API. So
-- this migration:
--
--   1. creates app_users and app_sessions and copies the accounts out of
--      auth.users, with the same ids and the same bcrypt password hashes;
--   2. points manage_user_roles / manage_user_mdas / manage_user_lgas /
--      api_keys at app_users instead of auth.users;
--   3. drops every row level security policy in the public schema and switches
--      row level security off;
--   4. drops the trigger and function results_stamp_entered_by and the
--      function can_write_result;
--   5. drops the stand-in auth schema (auth.users, auth.uid()) that
--      deploy/ansible/files/bootstrap.sql created.
--
-- Safe to run twice. Needs no superuser and creates no roles. Works on
-- Postgres 14 and later.

begin;

-- On a real Supabase project this would switch off the row level security that
-- protects the database from the public anon key. Refuse.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    raise exception 'Migration 24_app_auth is for the dashboard''s own Postgres database, not a Supabase project.';
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 1. Accounts and sessions                                            */
/* ------------------------------------------------------------------ */

create table if not exists app_users (
  id                   uuid primary key default gen_random_uuid(),
  email                text not null,
  -- bcrypt. Null: the account cannot sign in with a password (Microsoft only).
  password_hash        text,
  full_name            text,
  -- How the account came to exist: 'password' (created in Manage → Users, by
  -- first-user setup or by scripts/set-admin-login.mjs) or 'microsoft' (created
  -- by a first "Sign in with Microsoft").
  auth_provider        text not null default 'password'
                       check (auth_provider in ('password', 'microsoft')),
  -- Last time the account came in through "Sign in with Microsoft".
  microsoft_sign_in_at timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  last_sign_in_at      timestamptz
);
create unique index if not exists app_users_email_key on app_users (lower(email));

create table if not exists app_sessions (
  -- SHA-256 of the session token. The token itself is never stored.
  token_hash   text primary key,
  user_id      uuid not null references app_users(id) on delete cascade,
  -- 'web' (cookie), 'pwa' or 'native' (bearer token)
  client       text not null default 'web',
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at   timestamptz not null
);
create index if not exists idx_app_sessions_user_id on app_sessions (user_id);
create index if not exists idx_app_sessions_expires_at on app_sessions (expires_at);

-- Accounts keep their ids, so roles, assignments and API keys stay attached.
do $$
begin
  if to_regclass('auth.users') is not null then
    insert into app_users (id, email, password_hash, full_name, created_at, last_sign_in_at)
    select u.id, u.email, u.encrypted_password, nullif(u.raw_user_meta_data->>'full_name', ''),
           coalesce(u.created_at, now()), u.last_sign_in_at
      from auth.users u
     where u.email is not null
    on conflict do nothing;
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 2. Roles, assignments and API keys reference app_users              */
/* ------------------------------------------------------------------ */

do $$
declare
  t text;
  c record;
begin
  foreach t in array array['manage_user_roles', 'manage_user_mdas', 'manage_user_lgas', 'api_keys'] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    -- Whatever user_id points at today (auth.users, or app_users on a re-run).
    for c in
      select con.conname
        from pg_constraint con
        join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any (con.conkey)
       where con.conrelid = ('public.' || t)::regclass
         and con.contype = 'f'
         and att.attname = 'user_id'
    loop
      execute format('alter table public.%I drop constraint %I', t, c.conname);
    end loop;
    -- Rows of accounts that no longer exist would block the new constraint.
    execute format('delete from public.%I where user_id not in (select id from app_users)', t);
    execute format(
      'alter table public.%I add constraint %I foreign key (user_id) references app_users(id) on delete cascade',
      t, t || '_user_id_fkey');
  end loop;
end $$;

/* ------------------------------------------------------------------ */
/* 3. Row level security goes: the webapp checks every write itself    */
/* ------------------------------------------------------------------ */

do $$
declare p record;
begin
  for p in select schemaname, tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
  for p in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  loop
    execute format('alter table public.%I disable row level security', p.relname);
  end loop;
end $$;

/* ------------------------------------------------------------------ */
/* 4. Supabase-era trigger and functions                               */
/* ------------------------------------------------------------------ */

-- Stamped results with auth.uid()'s email; the webapp sets entered_by itself.
drop trigger if exists results_stamp_entered_by on results;
drop function if exists results_stamp_entered_by();

-- The rule lives in src/lib/manage-access.ts (resultWriteChecker) now.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as signature
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'can_write_result'
  loop
    execute format('drop function %s', f.signature);
  end loop;
end $$;

/* ------------------------------------------------------------------ */
/* 5. The stand-in auth schema                                         */
/* ------------------------------------------------------------------ */

-- Only the stand-in that bootstrap.sql made (it carries this comment), and
-- without CASCADE: if anything else still depends on it, fail and roll back
-- rather than drop that too.
do $$
begin
  if exists (select 1 from pg_namespace
              where nspname = 'auth'
                and obj_description(oid, 'pg_namespace') = 'abia-supabase-stand-in') then
    drop function if exists auth.uid();
    drop table if exists auth.users;
    drop schema auth;
  end if;
end $$;

commit;
