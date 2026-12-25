-- K12-MB-3a (owner 25/12): before students and parents come from ManageBac (MB-3b), the school
-- records its signed student data privacy agreement with OGC (Massachusetts model, adapted to
-- Vietnamese law). Records are kept, never changed: the latest is the one in force.
create table k12_dpa (
  org_id      uuid not null,
  id          uuid not null,
  signed_on   date not null,
  version     text not null check (char_length(version) between 1 and 60),
  reference   text not null check (char_length(reference) between 1 and 200),
  signatory   text not null check (char_length(signatory) between 1 and 120),
  recorded_by text not null,
  recorded_at timestamptz not null,
  primary key (org_id, id)
);
alter table k12_dpa enable row level security;
alter table k12_dpa force row level security;
create policy k12_dpa_tenant on k12_dpa using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_dpa from public;
grant select, insert on k12_dpa to ogc_app;

-- A school's own learner limit, set by a super admin (null = its package's: 15, K-12 400).
alter table org_package add column max_learners int check (max_learners between 1 and 5000);
grant update (max_learners) on org_package to ogc_app;
