-- Facility types and facility properties.
--
-- facility_types: the kinds of facility in a sector (Primary school,
--   Tertiary institution, General Hospital …). A facility (entities row) has
--   one type; entity_type keeps the type's name for older clients.
--
-- facility_properties: the details recorded about a facility, defined per
--   sector and optionally narrowed to one facility type (e.g. "Category" only
--   for tertiary institutions). Two types may each define a property with the
--   same key (e.g. "ownership") with different options; breakdowns group by key.
--   kind: choice | number | yes_no | text. options: JSON array of strings (choice).
--   is_breakdown: choice properties that split facility figures on sector pages.
--
-- entities.properties holds the values as { "<key>": value }.
-- Idempotent.

begin;

create table if not exists "facility_types" (
  "id"         uuid primary key default gen_random_uuid(),
  "sector_id"  uuid not null references "sectors"("id") on delete cascade,
  "name"       text not null,
  "description" text,
  "sort_order" integer not null default 0,
  "created_at" timestamptz not null default now(),
  unique ("sector_id", "name")
);

create table if not exists "facility_properties" (
  "id"               uuid primary key default gen_random_uuid(),
  "sector_id"        uuid not null references "sectors"("id") on delete cascade,
  "facility_type_id" uuid references "facility_types"("id") on delete cascade,
  "key"              text not null check ("key" ~ '^[a-z][a-z0-9_]*$'),
  "label"            text not null,
  "kind"             text not null default 'choice' check ("kind" in ('choice', 'number', 'yes_no', 'text')),
  "options"          jsonb not null default '[]'::jsonb check (jsonb_typeof("options") = 'array'),
  "help"             text,
  "is_required"      boolean not null default false,
  "is_breakdown"     boolean not null default false,
  "sort_order"       integer not null default 0,
  "created_at"       timestamptz not null default now()
);

-- One property per key for a sector's all-types scope, and per key per type.
create unique index if not exists "facility_properties_sector_key"
  on "facility_properties" ("sector_id", "key") where "facility_type_id" is null;
create unique index if not exists "facility_properties_type_key"
  on "facility_properties" ("facility_type_id", "key") where "facility_type_id" is not null;
create index if not exists "idx_facility_properties_sector" on "facility_properties" ("sector_id");

alter table "entities"
  add column if not exists "facility_type_id" uuid references "facility_types"("id") on delete set null,
  add column if not exists "properties" jsonb not null default '{}'::jsonb;
create index if not exists "idx_entities_facility_type" on "entities" ("facility_type_id");

alter table facility_types enable row level security;
alter table facility_properties enable row level security;
drop policy if exists "public read facility_types" on facility_types;
create policy "public read facility_types" on facility_types for select using (true);
drop policy if exists "public read facility_properties" on facility_properties;
create policy "public read facility_properties" on facility_properties for select using (true);

commit;
