-- CP-2 (owner 27/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §2.2–2.3).
--
-- 1. A unit names the criteria it assesses summatively (CP-1 criteria of its subject), so a year
--    plan can be checked against its frame.
alter table k12_unit add column summative_criteria uuid[] not null default '{}';

-- 2. The frame a programme's coordinator sets for a subject (and grade) in a school year: units,
--    weeks, how often each criterion is assessed summatively, the share of the grade's standards
--    to cover, and when the plan is due and approved.
create table k12_frame (
  org_id        uuid not null,
  id            uuid not null,
  year_id       uuid not null,
  subject_id    uuid not null,
  grade_id      uuid,
  units_min     int check (units_min between 0 and 60),
  units_max     int check (units_max between 0 and 60),
  weeks         int check (weeks between 1 and 60),
  summative_min int check (summative_min between 0 and 20),
  standards_pct int check (standards_pct between 0 and 100),
  submit_by     date,
  approve_by    date,
  note          text check (char_length(note) <= 2000),
  updated_by    text not null,
  updated_at    timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, subject_id) references k12_subject (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id),
  check (units_min is null or units_max is null or units_min <= units_max)
);
create unique index k12_frame_place on k12_frame
  (org_id, year_id, subject_id, coalesce(grade_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 3. The year plan of a subject (and grade): a Course Studio course (its units are the plan) with
--    a state. The Subject Lead (or the coordinator) writes and submits it; the coordinator
--    approves it or sends it back. Parallel classes follow the approved plan's course.
create table k12_plan (
  org_id       uuid not null,
  id           uuid not null,
  year_id      uuid not null,
  subject_id   uuid not null,
  grade_id     uuid,
  course_ref   text not null,
  state        text not null default 'draft' check (state in ('draft', 'submitted', 'approved', 'archived')),
  created_by   text not null,
  created_at   timestamptz not null,
  submitted_by text,
  submitted_at timestamptz,
  decided_by   text,
  decided_at   timestamptz,
  return_note  text check (char_length(return_note) <= 2000),
  primary key (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, subject_id) references k12_subject (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id),
  foreign key (org_id, course_ref) references authored_course (org_id, ref)
);
-- one live plan for a subject and grade in a year
create unique index k12_plan_place on k12_plan
  (org_id, year_id, subject_id, coalesce(grade_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where state <> 'archived';

do $$ declare t text; begin
  foreach t in array array['k12_frame', 'k12_plan'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
  end loop;
end $$;
grant select, insert, update on k12_frame to ogc_app;
grant select, insert on k12_plan to ogc_app;
grant update (course_ref, state, submitted_by, submitted_at, decided_by, decided_at, return_note) on k12_plan to ogc_app;
