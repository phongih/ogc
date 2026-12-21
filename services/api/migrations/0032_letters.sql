-- L-1 (owner 21/12): letters of encouragement to a learner, as in EduOS's "My letters".
-- One way only — a learner reads, never replies (no messaging with children). Senders: the class
-- teacher (to learners of their classes), a guardian (to their linked children), center staff.
-- A guardian also reads the letters sent to their child; staff see every letter and may hide one;
-- a sender may withdraw their own. Text only, up to 500 characters, with an optional sticker.
create table learner_letter (
  org_id       uuid not null,
  id           text not null check (id ~ '^LT-[0-9]{1,9}$'),
  learner_id   text not null,
  from_pid     text not null check (length(from_pid) between 1 and 200),
  from_name    text not null check (length(from_name) between 1 and 120),
  from_role    text not null check (from_role in ('teacher', 'guardian', 'staff')),
  body         text not null check (length(body) between 1 and 500),
  sticker      text check (length(sticker) between 1 and 16),
  at           timestamptz not null,
  read_at      timestamptz,
  hidden_by    text,
  hidden_at    timestamptz,
  primary key (org_id, id),
  check ((hidden_at is null) = (hidden_by is null)),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create index learner_letter_learner on learner_letter (org_id, learner_id, at desc);
create index learner_letter_sender on learner_letter (org_id, from_pid, at desc);

alter table learner_letter enable row level security;
alter table learner_letter force row level security;
create policy learner_letter_tenant on learner_letter
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on learner_letter from public;
grant select, insert on learner_letter to ogc_app;
grant update (read_at, hidden_by, hidden_at) on learner_letter to ogc_app;
