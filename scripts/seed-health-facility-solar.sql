-- Healthcare Facilities: restructure + functionality and solar power.
--
-- 1. Renames the Health thematic area "Primary Healthcare Facilities (PHCs)"
--    to "Healthcare Facilities". Its domains (01 Infrastructure Readiness …
--    09 Governance) are shared by three facility levels:
--
--      Primary   (PHCs)               run by Abia State Primary Health Care Development Agency
--      Secondary (General Hospitals)  run by Hospitals Management Board
--      Tertiary  (teaching/specialist) run by Ministry of Health
--
--    A facility's level is the MDA it sits under. Each indicator's
--    responsible MDA says which level answers it, so a facility is asked only
--    its own level's questions, and roll-up coverage counts only that level.
--
-- 2. The existing facility questions came from the PHC framework, so those
--    without a responsible MDA are tagged as PHC questions (ASPHCDA).
--
-- 3. Adds functionality and solar power questions to "01 — Infrastructure
--    Readiness" for every level. The facility carries its LGA and GPS
--    position, and the answers add up per LGA and statewide:
--      Yes/No  -> count (e.g. "Solarized PHCs" = PHCs answering Yes)
--      sizes   -> sum   (kWp, panels, kVA, kWh)
--      hours of power -> average
--    They have no target, so they do not change any score.
--
-- Safe to run more than once. Run with:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f scripts/seed-health-facility-solar.sql

begin;

do $$
declare
  v_sector_id uuid;
  v_thematic_id uuid;
  v_domain_id uuid;
  v_phc_mda uuid;
  v_mda_id uuid;
  v_seq int := 7; -- 01.1 … 01.7 already exist
  lvl record;
  ind record;
  yes_no constant jsonb := '[{"code": "A", "label": "Yes", "value": 100}, {"code": "B", "label": "No", "value": 0}]';
begin
  select id into v_sector_id from sectors where slug = 'health';
  if v_sector_id is null then
    raise exception 'Health sector (slug "health") not found';
  end if;

  -- 1. Rename the facility thematic area (or find it if already renamed).
  update thematic_areas
  set name = 'Healthcare Facilities',
      description = 'Facility-level readiness, service delivery, functionality and solar power for primary (PHCs), secondary (General Hospitals) and tertiary facilities. Each facility answers its own level''s questions; answers add up per LGA and statewide.'
  where sector_id = v_sector_id
    and name in ('Primary Healthcare Facilities (PHCs)', 'Healthcare Facilities')
  returning id into v_thematic_id;
  if v_thematic_id is null then
    raise exception 'Thematic area "Primary Healthcare Facilities (PHCs)" not found';
  end if;

  select id into v_domain_id
  from domains
  where thematic_area_id = v_thematic_id and name = '01 — Infrastructure Readiness';
  if v_domain_id is null then
    raise exception 'Domain "01 — Infrastructure Readiness" not found';
  end if;

  -- 2. Existing facility questions are PHC questions.
  select id into v_phc_mda
  from mdas
  where sector_id = v_sector_id and name = 'Abia State Primary Health Care Development Agency';
  if v_phc_mda is null then
    raise exception 'MDA "Abia State Primary Health Care Development Agency" not found';
  end if;

  update indicators i
  set responsible_mda_id = v_phc_mda
  from domains d
  where d.id = i.domain_id
    and d.thematic_area_id = v_thematic_id
    and i.collected_at = 'facility'
    and i.responsible_mda_id is null;

  -- 3. Functionality and solar questions per level, numbered 01.8 onwards.
  for lvl in
    select * from (values
      (1, 'PHCs', 'PHCs', 'PHC', 'Abia State Primary Health Care Development Agency'),
      (2, 'secondary facilities', 'Secondary facilities', 'secondary facility', 'Hospitals Management Board'),
      (3, 'tertiary facilities', 'Tertiary facilities', 'tertiary facility', 'Ministry of Health')
    ) as t(sort_key, plural, plural_cap, singular, mda_name)
    order by sort_key
  loop
    select m.id into v_mda_id
    from mdas m
    where m.sector_id = v_sector_id and m.name = lvl.mda_name;
    if v_mda_id is null then
      raise exception 'MDA "%" not found in the Health sector', lvl.mda_name;
    end if;

    for ind in
      select * from (values
        (1, 'Functional ' || lvl.plural, 'score', 'count', 'facilities',
         'Is this ' || lvl.singular || ' functional? Yes = open to patients, staffed and providing its basic services on the day of the visit. No = closed, abandoned or not providing services. LGA and statewide values are the number answering Yes.'),
        (2, 'Solarized ' || lvl.plural, 'score', 'count', 'facilities',
         'Does this ' || lvl.singular || ' have a solar power system installed (panels on site), working or not? LGA and statewide values are the number answering Yes.'),
        (3, lvl.plural_cap || ' with a working solar system', 'score', 'count', 'facilities',
         'Is the solar system working on the day of the visit (panels, inverter and batteries supplying power)? Answer No if there is no solar system. LGA and statewide values are the number answering Yes.'),
        (4, 'Solar PV capacity at ' || lvl.plural, 'number', 'sum', 'kWp',
         'Total rated capacity of the solar panels at this ' || lvl.singular || ', in kilowatt-peak (kWp). Example: 12 panels of 450 W = 5.4 kWp. Enter 0 if none. Added up per LGA and statewide.'),
        (5, 'Solar panels at ' || lvl.plural, 'number', 'sum', 'panels',
         'Number of solar panels installed at this ' || lvl.singular || '. Enter 0 if none. Added up per LGA and statewide.'),
        (6, 'Inverter capacity at ' || lvl.plural, 'number', 'sum', 'kVA',
         'Total rated capacity of the inverter(s) at this ' || lvl.singular || ', in kVA. Enter 0 if none. Added up per LGA and statewide.'),
        (7, 'Battery storage at ' || lvl.plural, 'number', 'sum', 'kWh',
         'Total usable battery storage at this ' || lvl.singular || ', in kilowatt-hours (kWh). Example: 4 batteries of 12 V 200 Ah = 4 × 2.4 kWh = 9.6 kWh. Enter 0 if none. Note the battery type (lithium, gel, lead-acid) in the result notes. Added up per LGA and statewide.'),
        (8, 'Hours of power per day at ' || lvl.plural, 'number', 'average', 'hours',
         'Average hours per day this ' || lvl.singular || ' has electricity from any source (grid, solar, generator) over the last month. LGA and statewide values are the average across facilities.')
      ) as t(sort_key, name, value_type, rollup, unit, description)
      order by sort_key
    loop
      v_seq := v_seq + 1;
      -- Match on the name without its number, so a rerun updates in place.
      update indicators
      set name = '01.' || v_seq || ' ' || ind.name,
          collected_at = 'facility',
          rollup_method = ind.rollup::indicator_rollup_method,
          count_values = case when ind.rollup = 'count' then array[100]::numeric[] else '{}'::numeric[] end,
          description = ind.description,
          value_type = ind.value_type::indicator_value_type,
          score_options = case when ind.value_type = 'score' then yes_no else null end,
          unit = ind.unit,
          responsible_mda_id = v_mda_id
      where domain_id = v_domain_id
        and regexp_replace(name, '^01\.\d+ ', '') = ind.name;
      if not found then
        insert into indicators (
          domain_id, collected_at, rollup_method, count_values, name, description,
          value_type, score_options, unit, direction, weight, frequency,
          responsible_mda_id, is_published
        )
        values (
          v_domain_id, 'facility', ind.rollup::indicator_rollup_method,
          case when ind.rollup = 'count' then array[100]::numeric[] else '{}'::numeric[] end,
          '01.' || v_seq || ' ' || ind.name, ind.description,
          ind.value_type::indicator_value_type,
          case when ind.value_type = 'score' then yes_no else null end,
          ind.unit, 'higher_is_better', 1, 'quarterly', v_mda_id, true
        );
      end if;
    end loop;
  end loop;
end
$$;

-- Facilities under ASPHCDA with no type get the standard PHC label.
update entities e
set entity_type = 'Primary Health Centre'
from mdas m
where m.id = e.mda_id
  and m.name = 'Abia State Primary Health Care Development Agency'
  and (e.entity_type is null or e.entity_type = '');

commit;
