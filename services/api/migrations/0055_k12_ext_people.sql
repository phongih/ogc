-- K12-MB-2a (owner 24/12, OGC-ADR-091): ManageBac teachers, classes and year groups. Teachers and
-- classes are created by the directory worker (ids like tch-…, cls-…, not uuids), homerooms by OGC:
-- k12_ext keeps the ManageBac id of each, as text.
alter table k12_ext alter column ogc_id type text using ogc_id::text;
alter table k12_ext add constraint k12_ext_ogc_id_len check (char_length(ogc_id) between 1 and 64);
alter table k12_ext drop constraint k12_ext_kind_check;
alter table k12_ext add constraint k12_ext_kind_check
  check (kind in ('programme', 'year', 'term', 'subject', 'teacher', 'class', 'homeroom'));
grant delete on k12_ext to ogc_app;
alter table k12_mb_connection add column last_people jsonb;
