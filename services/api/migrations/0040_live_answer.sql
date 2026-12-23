-- LQ-1 (owner 23/12, OGC-ADR-078): learners answer the teacher's question on their own device
-- (or on the class device, chosen by name). One answer per learner per question; a correct
-- scored answer gives one "Class star" (live_star, given_by = whoever sent the answer).
create table live_answer (
  org_id     uuid not null,
  id         uuid not null,
  live_id    uuid not null,
  ask_id     text not null check (char_length(ask_id) <= 64),
  learner_id text not null,
  choice     integer check (choice is null or choice between 0 and 9),
  text       text check (text is null or char_length(text) <= 200),
  correct    boolean,
  ms         integer not null check (ms >= 0),
  sent_by    text not null,
  at         timestamptz not null,
  primary key (org_id, id),
  unique (org_id, live_id, ask_id, learner_id),
  foreign key (org_id, live_id) references live_class (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  check ((choice is null) <> (text is null))
);
alter table live_answer enable row level security;
alter table live_answer force row level security;
create policy live_answer_tenant on live_answer using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on live_answer from public;
grant select, insert on live_answer to ogc_app;
