-- WF-2b (owner 30/12): next year's plan, after EduOS's Workforce › Forecast & Simulation (code
-- only). A scenario holds what the school changes from this year; the numbers are worked out on
-- demand from this year's classes, timetable and enrolment, never stored:
--   retention   share of each grade's students who go on to the next grade (%);
--   intake      new students per grade next year ({grade id: n});
--   lines       classes and periods a class for a grade × subject, where the school changes OGC's
--               suggestion ([{gradeId, subjectId, classes, periods}]);
--   staff       teachers leaving, or with another FTE ([{teacherId, leaving, fte}]);
--   hires       planned hires by subject group ([{id, area, label, fte}]) — WF-2c builds on these.
-- Who leaves is personnel planning: only staff with workforce:manage read or write scenarios.
create table k12_wf_scenario (
  org_id     uuid not null,
  id         uuid not null,
  name       text not null check (char_length(name) between 1 and 80),
  note       text check (char_length(note) <= 1000),
  retention  numeric(5, 2) not null default 95 check (retention between 0 and 100),
  intake     jsonb not null default '{}',
  lines      jsonb not null default '[]',
  staff      jsonb not null default '[]',
  hires      jsonb not null default '[]',
  chosen     boolean not null default false,
  created_by text not null,
  created_at timestamptz not null,
  updated_by text not null,
  updated_name text not null check (char_length(updated_name) <= 120),
  updated_at timestamptz not null,
  primary key (org_id, id)
);
-- one chosen plan at a time
create unique index k12_wf_scenario_chosen on k12_wf_scenario (org_id) where chosen;
alter table k12_wf_scenario enable row level security;
alter table k12_wf_scenario force row level security;
create policy k12_wf_scenario_tenant on k12_wf_scenario
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_wf_scenario from public;
grant select, insert, update, delete on k12_wf_scenario to ogc_app;
