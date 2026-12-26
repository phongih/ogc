-- K12 class page (owner 26/12): a K-12 subject class follows one Course Studio course of its subject
-- (and grade), chosen by its teachers, the programme's coordinator or the school's administrators.
-- The class's "Units" tab shows that course's units (R-3), so parallel classes (A, B) can share a plan.
-- Separate from class_course_link (the language school's propose-then-link flow).
create table k12_class_course (
  org_id     uuid not null,
  class_id   text not null,
  course_ref text not null,
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, class_id),
  foreign key (org_id, class_id) references class (org_id, id) on delete cascade,
  foreign key (org_id, course_ref) references authored_course (org_id, ref) on delete cascade
);
create index k12_class_course_course on k12_class_course (org_id, course_ref);
alter table k12_class_course enable row level security;
alter table k12_class_course force row level security;
create policy k12_class_course_tenant on k12_class_course using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_class_course from public;
grant select, insert, update, delete on k12_class_course to ogc_app;
