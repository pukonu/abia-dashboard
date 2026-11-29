-- Mailing lists for the weekly digest.
--
-- Until now the digest went only to people who signed themselves up at
-- /subscribe (digest_subscriptions). A Super Admin can now also keep named
-- lists of addresses in Manage → Digests and mailing lists; every list with
-- receives_digest = true is sent the weekly digest too.
--
-- Unsubscribing always wins. An address is never sent the digest while its
-- digest_subscriptions row has unsubscribed_at set, whatever lists it is on.
-- A list member with no digest_subscriptions row gets one the first time the
-- digest is sent to it (source = 'mailing_list'), which gives it a personal
-- unsubscribe link like everybody else.
--
-- Addresses are stored lower-cased. Safe to run twice.

begin;

create table if not exists mailing_lists (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(btrim(name)) between 1 and 120),
  description     text,
  receives_digest boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- One list per name, whatever the capitals.
create unique index if not exists mailing_lists_name_key on mailing_lists (lower(name));

create table if not exists mailing_list_members (
  id       uuid primary key default gen_random_uuid(),
  list_id  uuid not null references mailing_lists(id) on delete cascade,
  email    text not null check (email = lower(email) and length(email) <= 254),
  name     text,
  added_at timestamptz not null default now(),
  -- name or email of the Super Admin who added the address
  added_by text,
  constraint mailing_list_members_list_email_key unique (list_id, email)
);
create index if not exists idx_mailing_list_members_email on mailing_list_members (email);

-- Where a digest_subscriptions row came from: the public form, or a mailing
-- list (created on the first send to a list member).
alter table digest_subscriptions
  add column if not exists source text not null default 'subscribe';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'digest_subscriptions_source_check') then
    alter table digest_subscriptions
      add constraint digest_subscriptions_source_check check (source in ('subscribe', 'mailing_list'));
  end if;
end $$;

commit;
