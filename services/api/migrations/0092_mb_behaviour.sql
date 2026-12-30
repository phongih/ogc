-- SP-4a (owner 30/12): ManageBac's behaviour notes, a read-only mirror for the Student Profile's
-- Behaviour tab (learned from EduOS's behaviour sync, code only). ManageBac is the source: OGC
-- never writes them; OGC's own notes stay in k12_behaviour (K12-4b).
create table k12_mb_behaviour (
  org_id         uuid not null,
  ext_id         text not null check (ext_id ~ '^[0-9]{1,15}$'),
  learner_id     text not null,
  type_label     text not null check (char_length(type_label) between 1 and 120),
  incident_at    timestamptz not null,
  details        text check (char_length(details) <= 4000),
  next_step      text check (char_length(next_step) <= 300),
  next_step_on   date,
  to_parents     boolean not null default false,
  to_student     boolean not null default false,
  mb_updated_at  timestamptz,
  fetched_at     timestamptz not null,
  primary key (org_id, ext_id),
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade
);
create index k12_mb_behaviour_learner on k12_mb_behaviour (org_id, learner_id, incident_at desc);
alter table k12_mb_behaviour enable row level security;
alter table k12_mb_behaviour force row level security;
create policy k12_mb_behaviour_tenant on k12_mb_behaviour using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_mb_behaviour from public;
grant select, insert, update, delete on k12_mb_behaviour to ogc_app;
