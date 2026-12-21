-- C-4 (owner 21/12): a published course given to single learners, with an optional due date.
-- Staff (courses:link) give it to any learner of their centers; a teacher to the learners of their
-- own classes. A learner takes it in My Learning exactly like a class course. Revoking keeps the row
-- (who and when), so history stays; one active assignment per learner and course.
create table course_assignment (
  org_id          uuid not null,
  id              text not null check (id ~ '^CA-[0-9]{1,9}$'),
  learner_id      text not null,
  course_ref      text not null,
  due_on          date,
  assigned_by     text not null check (length(assigned_by) between 1 and 200),
  assigned_by_pid text not null check (length(assigned_by_pid) between 1 and 200),
  assigned_at     timestamptz not null,
  revoked_by      text check (length(revoked_by) between 1 and 200),
  revoked_at      timestamptz,
  primary key (org_id, id),
  check ((revoked_at is null) = (revoked_by is null)),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, course_ref) references authored_course (org_id, ref)
);
create unique index course_assignment_one_active on course_assignment (org_id, learner_id, course_ref)
  where revoked_at is null;

alter table course_assignment enable row level security;
alter table course_assignment force row level security;
create policy course_assignment_tenant on course_assignment
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on course_assignment from public;
grant select, insert on course_assignment to ogc_app;
grant update (due_on, revoked_by, revoked_at) on course_assignment to ogc_app;
