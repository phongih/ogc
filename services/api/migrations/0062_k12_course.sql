-- K12-CS (owner 25/12): a K-12 school's Course Studio. A course belongs to a subject (and so a
-- programme) and, usually, a grade of that programme — from the school's own structure, instead of
-- a language level. The course's content is unchanged (its "level" shows the grade's name).
create table k12_course (
  org_id     uuid not null,
  course_ref text not null,
  subject_id uuid not null,
  grade_id   uuid,
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, course_ref),
  foreign key (org_id, course_ref) references authored_course (org_id, ref) on delete cascade,
  foreign key (org_id, subject_id) references k12_subject (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id)
);
create index k12_course_subject on k12_course (org_id, subject_id);
alter table k12_course enable row level security;
alter table k12_course force row level security;
create policy k12_course_tenant on k12_course using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_course from public;
grant select, insert, update, delete on k12_course to ogc_app;
