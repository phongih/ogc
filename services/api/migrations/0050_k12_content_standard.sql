-- K12-1c (owner 24/12, OGC-ADR-087): Course Studio lessons and questions linked to standards — the
-- data under the coverage and crosswalk matrices. A link names a lesson (block_id '') or one block
-- of it (a quiz, practice, speaking…) by the ids the course content already carries; the course,
-- its drafts and its immutable published versions are not touched. Staff with school:manage and
-- the teacher who owns the course link and unlink; everything is audited.
create table k12_content_standard (
  org_id      uuid not null,
  course_ref  text not null,
  lesson_id   text not null check (char_length(lesson_id) between 1 and 64),
  block_id    text not null default '' check (char_length(block_id) <= 64),
  standard_id uuid not null,
  added_by    text not null,
  added_at    timestamptz not null,
  primary key (org_id, course_ref, lesson_id, block_id, standard_id),
  foreign key (org_id, course_ref) references authored_course (org_id, ref),
  foreign key (org_id, standard_id) references k12_standard (org_id, id)
);
create index k12_content_standard_std on k12_content_standard (org_id, standard_id);
alter table k12_content_standard enable row level security;
alter table k12_content_standard force row level security;
create policy k12_content_standard_tenant on k12_content_standard
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_content_standard from public;
grant select, insert, delete on k12_content_standard to ogc_app;
