-- K12-3a (owner 28/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §4, §9): the gradebook.
-- One row per task and learner. Owner's choice: this year the grades are read from ManageBac each
-- night (read only, under the signed data agreement); teachers grade in OGC once the school moves.
--   levels  MYP criterion levels / PYP strand levels: [{ "code": "A", "score": 5 }]
--   points  raw points (DP, PYP), with max_points; mark: the grade given (7, B-, …)
--   status  graded | na (not assessed) | exempt (no grade needed) | complete | incomplete | submitted
-- Grades and comments are personal data: only the class's teachers and the academic roles read them.
create table k12_result (
  org_id     uuid not null,
  id         uuid not null,
  task_id    uuid not null,
  learner_id text not null,
  source     text not null default 'managebac' check (source in ('managebac', 'ogc')),
  points     numeric(8, 2),
  max_points numeric(8, 2),
  mark       text check (char_length(mark) <= 20),
  levels     jsonb not null default '[]',
  status     text not null check (status in ('graded', 'na', 'exempt', 'complete', 'incomplete', 'submitted')),
  comment    text check (char_length(comment) <= 8000),
  graded_at  timestamptz,
  fetched_at timestamptz,
  updated_by text,
  updated_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, task_id, learner_id)
);
create index k12_result_learner on k12_result (org_id, learner_id);
alter table k12_result enable row level security;
alter table k12_result force row level security;
create policy k12_result_tenant on k12_result using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_result from public;
grant select, insert, update, delete on k12_result to ogc_app;
