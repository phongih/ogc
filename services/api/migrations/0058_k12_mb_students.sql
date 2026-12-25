-- K12-MB-3b (owner 25/12): students and parents from ManageBac, after the signed agreement (0057).
-- A student's profile: birthday, gender and student number from ManageBac (no photo here, MB-3c).
alter table k12_student add column birthday date;
alter table k12_student add column gender text check (gender in ('male', 'female'));
alter table k12_student add column student_no text check (char_length(student_no) <= 40);
-- when OGC recorded the parent's consent from the school's enrolment records (the consent itself is
-- kept by IIOS, ADR-050): bookkeeping, so each student is recorded once
alter table k12_student add column mb_consent_at timestamptz;
grant update (birthday, gender, student_no, mb_consent_at) on k12_student to ogc_app;

alter table k12_ext drop constraint k12_ext_kind_check;
alter table k12_ext add constraint k12_ext_kind_check
  check (kind in ('programme', 'year', 'term', 'subject', 'teacher', 'class', 'homeroom', 'student', 'guardian'));

-- What was read from ManageBac, between "Read from ManageBac" and the import (read in parts, to stay
-- under the proxy's timeout). Replaced by each new reading; kept at most 7 days.
create table k12_mb_stage (
  org_id     uuid not null,
  kind       text not null check (kind in ('student', 'parent', 'membership')),
  ext_id     text not null check (char_length(ext_id) between 1 and 80),
  data       jsonb not null,
  fetched_at timestamptz not null,
  primary key (org_id, kind, ext_id)
);
alter table k12_mb_stage enable row level security;
alter table k12_mb_stage force row level security;
create policy k12_mb_stage_tenant on k12_mb_stage using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_mb_stage from public;
grant select, insert, update, delete on k12_mb_stage to ogc_app;
