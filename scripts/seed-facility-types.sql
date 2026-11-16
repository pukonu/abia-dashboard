-- Starter facility types and properties for Education and Health.
-- Edit them afterwards in Manage › Facility types / Facility properties.
-- Needs migration 21. Safe to run more than once (inserts only what is missing).
-- Run with: psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f scripts/seed-facility-types.sql

begin;

with s as (select id, slug from sectors where slug in ('education', 'health'))
insert into facility_types (sector_id, name, sort_order)
select s.id, t.name, t.sort_order
from s join (values
  ('education', 'Primary school', 1),
  ('education', 'Junior secondary school', 2),
  ('education', 'Senior secondary school', 3),
  ('education', 'Technical college', 4),
  ('education', 'Tertiary institution', 5),
  ('health', 'Primary Health Centre', 1),
  ('health', 'General Hospital', 2),
  ('health', 'Cottage Hospital', 3),
  ('health', 'Specialist Hospital', 4),
  ('health', 'Teaching Hospital', 5)
) as t(slug, name, sort_order) on t.slug = s.slug
on conflict (sector_id, name) do nothing;

-- Properties for every school type (each type gets its own copy, so options can differ from tertiary).
insert into facility_properties (sector_id, facility_type_id, key, label, kind, options, is_required, is_breakdown, sort_order)
select ft.sector_id, ft.id, p.key, p.label, p.kind, p.options::jsonb, p.req, p.brk, p.sort_order
from facility_types ft
join sectors s on s.id = ft.sector_id and s.slug = 'education'
cross join (values
  ('ownership', 'Ownership', 'choice', '["Public", "Private", "Mission", "Community"]', true, true, 1),
  ('day_boarding', 'Day or boarding', 'choice', '["Day", "Boarding", "Day and boarding"]', false, false, 2),
  ('shifts', 'Shifts', 'choice', '["Single shift", "Double shift"]', false, false, 3)
) as p(key, label, kind, options, req, brk, sort_order)
where ft.name <> 'Tertiary institution'
on conflict do nothing;

insert into facility_properties (sector_id, facility_type_id, key, label, kind, options, is_required, is_breakdown, sort_order)
select ft.sector_id, ft.id, p.key, p.label, p.kind, p.options::jsonb, p.req, p.brk, p.sort_order
from facility_types ft
join sectors s on s.id = ft.sector_id and s.slug = 'education'
cross join (values
  ('ownership', 'Ownership', 'choice', '["Federal", "State", "Private"]', true, true, 1),
  ('category', 'Category', 'choice', '["University", "Polytechnic", "College of Education", "Monotechnic", "Health / Nursing college"]', true, true, 2),
  ('accreditation', 'Accreditation status', 'choice', '["Full", "Interim", "Denied", "Not yet visited"]', false, false, 3),
  ('student_capacity', 'Student capacity', 'number', '[]', false, false, 4)
) as p(key, label, kind, options, req, brk, sort_order)
where ft.name = 'Tertiary institution'
on conflict do nothing;

-- Health: ownership for every facility type.
insert into facility_properties (sector_id, facility_type_id, key, label, kind, options, is_required, is_breakdown, sort_order)
select s.id, null, 'ownership', 'Ownership', 'choice', '["Public", "Private", "Faith-based"]'::jsonb, true, true, 1
from sectors s where s.slug = 'health'
on conflict do nothing;

-- Existing facilities: link a type from their free-text type, and mark health facilities under a state MDA as Public.
update entities e
set facility_type_id = ft.id
from mdas m, facility_types ft
where m.id = e.mda_id and ft.sector_id = m.sector_id
  and e.facility_type_id is null and lower(ft.name) = lower(e.entity_type);

update entities e
set properties = e.properties || '{"ownership": "Public"}'::jsonb
from mdas m join sectors s on s.id = m.sector_id
where m.id = e.mda_id and s.slug = 'health' and not (e.properties ? 'ownership');

commit;
