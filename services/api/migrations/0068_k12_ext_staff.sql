-- MB-2i (owner 27/12): ManageBac people who teach no class, as the administrator chose them —
-- invited as staff with Basic access ('staff', the OGC principal id), or skipped ('skip', '-').
-- A 'teacher' choice uses the existing 'teacher' kind.
alter table k12_ext drop constraint k12_ext_kind_check;
alter table k12_ext add constraint k12_ext_kind_check
  check (kind in ('programme', 'year', 'term', 'subject', 'teacher', 'class', 'homeroom', 'student', 'guardian', 'staff', 'skip'));
