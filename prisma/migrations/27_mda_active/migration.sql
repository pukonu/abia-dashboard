-- An on/off switch for agencies (MDAs).
--
-- A disabled agency is kept, with its indicators, targets and facilities, but
-- it and everything it is responsible for drop out of the dashboard, the
-- reports, the weekly digest, the open data API and the AI connector. Setting
-- is_active back to true restores all of it. Nothing is deleted.
begin;

alter table mdas
  add column if not exists is_active boolean not null default true;

-- The Office of the Governor is disabled at the owner's instruction
-- (29 Nov 2026). Re-enable it in Manage → MDAs, or with:
--   update mdas set is_active = true where name = 'Office of the Governor';
update mdas set is_active = false where name = 'Office of the Governor' and is_active;

commit;
