-- K12-2b (owner 24/12, OGC-ADR-089): daily attendance of a homeroom class. The form teacher (or a
-- staff member) marks each student of the homeroom once a day: present, late, absent or excused
-- (absent with the school's leave). Period attendance stays on the subject classes' sessions
-- (K12-2a); the homeroom page shows both side by side. A note is for staff and the form teacher
-- only; the family sees the mark.
create table k12_homeroom_attendance (
  org_id      uuid not null,
  homeroom_id uuid not null,
  on_date     date not null,
  learner_id  text not null,
  mark        text not null check (mark in ('present', 'late', 'absent', 'excused')),
  note        text check (note is null or char_length(note) <= 200),
  marked_by   text not null,
  marked_at   timestamptz not null,
  primary key (org_id, homeroom_id, on_date, learner_id),
  foreign key (org_id, homeroom_id) references k12_homeroom (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create index k12_homeroom_attendance_learner on k12_homeroom_attendance (org_id, learner_id, on_date);
alter table k12_homeroom_attendance enable row level security;
alter table k12_homeroom_attendance force row level security;
create policy k12_homeroom_attendance_tenant on k12_homeroom_attendance
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_homeroom_attendance from public;
grant select, insert, update on k12_homeroom_attendance to ogc_app;
