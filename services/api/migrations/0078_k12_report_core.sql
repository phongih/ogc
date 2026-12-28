-- RC-3b (owner 28/12): the report card's MYP interdisciplinary unit (IDU, criteria A–C) and the
-- DP Core (TOK grade A–E, the extended essay's progress, CAS progress and learning outcomes),
-- one row per learner, period and kind. The PYP units of inquiry come from the unit plans and
-- component marks from the DP subjects' criteria, so they need no table.
create table k12_report_core (
  org_id     uuid not null,
  period_id  uuid not null,
  learner_id text not null,
  kind       text not null check (kind in ('idu', 'tok', 'ee', 'cas')),
  data       jsonb not null,
  comment    text check (comment is null or char_length(comment) <= 4000),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, period_id, learner_id, kind),
  foreign key (org_id, period_id) references k12_report_period (org_id, id)
);
alter table k12_report_core enable row level security;
alter table k12_report_core force row level security;
create policy k12_report_core_tenant on k12_report_core using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_report_core from public;
grant select, insert, update, delete on k12_report_core to ogc_app;
