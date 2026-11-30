-- New Sector Dashboard indicators requested by the owner (30 Nov 2026).
--
-- Health:    Solarized primary healthcare centres (ASPHCDA, Facility Network).
-- Education: private school enrolment and counts, and school ratings
--            (Outstanding, Good, Requires Improvement, Inadequate) for public
--            and private schools, all reported by MBSE.
--
-- No targets and no values: agencies enter their own figures. Each insert is
-- skipped when an indicator of the same name already exists in the group, so
-- re-running is harmless. Groups and agencies are found by name.
begin;

with spec(sector, domain, mda, name, description, unit, direction, frequency) as (
  values
    ('Health', 'Facility Network', 'ASPHCDA',
     'Solarized primary healthcare centres',
     'PHCs with a solar installation that gives them adequate electricity.',
     'facilities', 'higher_is_better', 'quarterly'),

    ('Education', 'Enrolment & Access', 'MBSE',
     'Total private school enrolment',
     'Learners enrolled across private primary and secondary schools.',
     'learners', 'higher_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Total private schools',
     'Registered private primary and secondary schools in the state.',
     'schools', 'higher_is_better', 'yearly'),

    ('Education', 'School Network', 'MBSE',
     'Public schools rated Outstanding',
     'Public schools rated Outstanding at their latest quality assessment.',
     'schools', 'higher_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Public schools rated Good',
     'Public schools rated Good at their latest quality assessment.',
     'schools', 'higher_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Public schools rated Requires Improvement',
     'Public schools rated Requires Improvement at their latest quality assessment.',
     'schools', 'lower_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Public schools rated Inadequate',
     'Public schools rated Inadequate at their latest quality assessment.',
     'schools', 'lower_is_better', 'quarterly'),

    ('Education', 'School Network', 'MBSE',
     'Private schools rated Outstanding',
     'Private schools rated Outstanding at their latest quality assessment.',
     'schools', 'higher_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Private schools rated Good',
     'Private schools rated Good at their latest quality assessment.',
     'schools', 'higher_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Private schools rated Requires Improvement',
     'Private schools rated Requires Improvement at their latest quality assessment.',
     'schools', 'lower_is_better', 'quarterly'),
    ('Education', 'School Network', 'MBSE',
     'Private schools rated Inadequate',
     'Private schools rated Inadequate at their latest quality assessment.',
     'schools', 'lower_is_better', 'quarterly')
),
resolved as (
  select d.id as domain_id, m.id as mda_id, spec.*
  from spec
  join sectors s on s.name = spec.sector
  join thematic_areas t on t.sector_id = s.id and t.name = 'Sector Dashboard'
  join domains d on d.thematic_area_id = t.id and d.name = spec.domain
  join mdas m on m.abbreviation = spec.mda
)
insert into indicators
  (domain_id, name, description, unit, direction, weight, indicator_scope, value_type,
   frequency, responsible_mda_id, is_published, collected_at, rollup_method)
select
  r.domain_id, r.name, r.description, r.unit, r.direction::direction, 1, 'state', 'number',
  r.frequency::frequency, r.mda_id, true, 'state', 'average'
from resolved r
where not exists (select 1 from indicators i where i.domain_id = r.domain_id and i.name = r.name);

commit;
