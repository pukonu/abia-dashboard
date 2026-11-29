-- Run once on a brand-new RDS database, before the migrations (build-schema.sh
-- does this).
--
-- Migrations 1–22 were written for Supabase and reference auth.users and
-- auth.uid(). This creates just enough of a stand-in for them to replay.
-- Migration 24_app_auth moves any accounts in it to app_users and drops it
-- again, so a finished build has no auth schema.
--
-- The Supabase role "authenticated" is deliberately not created: the app's
-- role on RDS may not create roles. build-schema.sh points the four policies
-- that name it at PUBLIC instead.

-- gen_random_uuid() is built in from Postgres 13; older servers need pgcrypto.
do $$
begin
  if current_setting('server_version_num')::int < 130000 then
    create extension if not exists pgcrypto;
  end if;
end $$;

create schema if not exists auth;
comment on schema auth is 'abia-supabase-stand-in';

create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  encrypted_password text,
  raw_user_meta_data jsonb,
  created_at         timestamptz default now(),
  last_sign_in_at    timestamptz
);

create or replace function auth.uid() returns uuid
language sql stable as $$ select null::uuid $$;
