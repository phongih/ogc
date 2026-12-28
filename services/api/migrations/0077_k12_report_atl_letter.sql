-- RC-3a (owner 28/12): the report card's letter to families and its ATL.
--  - k12_report_period.letter: {en, vi, signers:[{name, title}]} written by the programme's
--    coordinator for the period; signatures are names and titles only (no signature images).
--  - k12_report_atl_skill: the 1–2 ATL skill clusters a class reports on in a period.
--  - k12_report_atl: each learner's level in those skills (novice … expert).
alter table k12_report_period add column letter jsonb;
create table k12_report_atl_skill (
  org_id     uuid not null,
  period_id  uuid not null,
  class_id   text not null,
  skills     text[] not null check (cardinality(skills) between 0 and 2),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, period_id, class_id),
  foreign key (org_id, period_id) references k12_report_period (org_id, id)
);
create table k12_report_atl (
  org_id     uuid not null,
  period_id  uuid not null,
  class_id   text not null,
  learner_id text not null,
  skill      text not null check (char_length(skill) between 1 and 40),
  level      text not null check (level in ('novice', 'learner', 'practitioner', 'expert')),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, period_id, class_id, learner_id, skill),
  foreign key (org_id, period_id) references k12_report_period (org_id, id)
);
do $$ declare t text; begin
  foreach t in array array['k12_report_atl_skill', 'k12_report_atl'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
