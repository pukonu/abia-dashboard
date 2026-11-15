-- Facility coordinates.
--
-- A facility (the `entities` table) can now carry a map position. Every
-- column is optional: a facility with no position behaves exactly as before,
-- and the apps show a map only when both latitude and longitude are set.
--
-- latitude / longitude are decimal degrees (WGS84). The gps_* columns record
-- how good a phone-captured position is and who took it; they stay null for
-- coordinates typed in or loaded from a list.

begin;

alter table entities
  add column latitude double precision,
  add column longitude double precision,
  add column gps_accuracy_m double precision,
  add column gps_captured_at timestamptz,
  add column gps_captured_by text,
  add constraint entities_latitude_range
    check (latitude is null or latitude between -90 and 90),
  add constraint entities_longitude_range
    check (longitude is null or longitude between -180 and 180);

commit;
