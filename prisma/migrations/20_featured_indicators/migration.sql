-- Featured indicators.
--
-- An indicator with a featured_rank is shown as a headline figure at the top
-- of its sector's page, in rank order (1 first). Null = not featured, which is
-- every indicator until someone picks them in Manage. Idempotent.

alter table "indicators"
  add column if not exists "featured_rank" smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'indicators_featured_rank_range') then
    alter table "indicators"
      add constraint "indicators_featured_rank_range"
      check ("featured_rank" is null or "featured_rank" between 1 and 99);
  end if;
end
$$;

create index if not exists "idx_indicators_featured"
  on "indicators" ("featured_rank")
  where "featured_rank" is not null;
