-- K12-4a (owner 28/12): the contact book. The school (the learner's teachers, homeroom teacher,
-- advisers, the coordinators and administrators) and the learner's guardians write to each other
-- about the learner; the homeroom teacher writes daily notes; a guardian asks a teacher to meet
-- (or a teacher a guardian). Learners neither see nor write here.
create table k12_contact_entry (
  org_id      uuid not null,
  id          uuid not null,
  learner_id  text not null,
  kind        text not null check (kind in ('note', 'daily', 'reply')),
  parent_id   uuid,
  author_pid  text not null,
  author_role text not null check (author_role in ('teacher', 'staff', 'guardian')),
  author_name text not null check (char_length(author_name) between 1 and 120),
  body        text not null check (char_length(body) between 1 and 4000),
  on_date     date,
  created_at  timestamptz not null,
  hidden_at   timestamptz,
  hidden_by   text,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, parent_id) references k12_contact_entry (org_id, id),
  check ((kind = 'reply') = (parent_id is not null)),
  check ((kind = 'daily') = (on_date is not null)),
  check (author_role <> 'guardian' or kind in ('note', 'reply'))
);
create index k12_contact_entry_learner on k12_contact_entry (org_id, learner_id, created_at desc);
create unique index k12_contact_daily_one on k12_contact_entry (org_id, learner_id, on_date, author_pid)
  where kind = 'daily';
create table k12_contact_read (
  org_id       uuid not null,
  entry_id     uuid not null,
  principal_id text not null,
  read_at      timestamptz not null,
  primary key (org_id, entry_id, principal_id),
  foreign key (org_id, entry_id) references k12_contact_entry (org_id, id)
);
create table k12_contact_meeting (
  org_id            uuid not null,
  id                uuid not null,
  learner_id        text not null,
  teacher_id        text not null,
  requested_by_pid  text not null,
  requested_by_role text not null check (requested_by_role in ('teacher', 'guardian')),
  requested_by_name text not null,
  topic             text not null check (char_length(topic) between 1 and 300),
  options           timestamptz[] not null check (cardinality(options) between 1 and 3),
  state             text not null default 'requested' check (state in ('requested', 'confirmed', 'declined', 'cancelled')),
  chosen_at         timestamptz,
  place             text check (char_length(place) <= 300),
  note              text check (char_length(note) <= 1000),
  decided_by        text,
  decided_at        timestamptz,
  created_at        timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, teacher_id) references teacher (org_id, id),
  check ((state = 'confirmed') = (chosen_at is not null))
);
create index k12_contact_meeting_learner on k12_contact_meeting (org_id, learner_id);
do $$ declare t text; begin
  foreach t in array array['k12_contact_entry', 'k12_contact_read', 'k12_contact_meeting'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update on %I to ogc_app', t);
  end loop;
end $$;
