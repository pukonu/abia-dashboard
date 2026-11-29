-- Super Admin approval of statewide figures ("verified").
--
-- One row per indicator and period: the statewide value the Super Admin
-- approved, who approved it and when. A figure counts as verified only while
-- the dashboard's current statewide value for that indicator and period still
-- equals the approved value, so a later edit (or a changed roll-up) removes
-- the mark without any trigger. Approving again replaces the row.
begin;

create table if not exists result_verifications (
  indicator_id   uuid not null references indicators(id) on delete cascade,
  time_period_id uuid not null references time_periods(id) on delete cascade,
  -- the statewide value that was approved
  value          numeric not null,
  -- name or email of the Super Admin who approved it
  verified_by    text,
  verified_at    timestamptz not null default now(),
  primary key (indicator_id, time_period_id)
);

commit;
