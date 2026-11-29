-- Agency compliance, shown to the Governor in the weekly digest email.
--
-- Each agency (MDA) is at one of three stages, set by a Super Admin in
-- Manage → Agency compliance: not_complied (the default), in_progress, or
-- verified (set only after the agency has complied). Who set it and when are
-- kept beside it. Nothing moves automatically.
begin;

alter table mdas
  add column if not exists compliance_status text not null default 'not_complied',
  add column if not exists compliance_updated_at timestamptz,
  add column if not exists compliance_updated_by text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'mdas_compliance_status_check') then
    alter table mdas
      add constraint mdas_compliance_status_check
      check (compliance_status in ('not_complied', 'in_progress', 'verified'));
  end if;
end $$;

commit;
