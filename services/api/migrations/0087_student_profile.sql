-- SP-1 (owner 29/12): OGC's own fields of a learner's profile (ManageBac's stay read-only):
-- another name the learner goes by, the school's internal notes, support needs (health, learning).
-- The school side only: families never read these.
create table k12_student_profile (
  org_id     uuid not null,
  learner_id text not null,
  nickname   text check (char_length(nickname) between 1 and 60),
  notes      text check (char_length(notes) <= 4000),
  support    text check (char_length(support) <= 4000),
  updated_by text not null,
  updated_by_name text not null,
  updated_at timestamptz not null,
  primary key (org_id, learner_id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
alter table k12_student_profile enable row level security;
alter table k12_student_profile force row level security;
create policy k12_student_profile_tenant on k12_student_profile
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_student_profile from public;
grant select, insert, update on k12_student_profile to ogc_app;
