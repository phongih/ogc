-- PTC-1 (owner 02/01/2027): parent–teacher conferences of a K-12 school. The school opens a
-- conference (parent–teacher or three-way) over one or more time windows; each taking-part
-- teacher gets slots (skipping their lessons); a verified guardian books a slot with one of their
-- child's teachers (or staff book for them); the teacher checks in, completes, writes notes and
-- actions, and shares the ones they choose with the family. Learners see none of it.
create table k12_conference (
  org_id          uuid not null,
  id              uuid not null,
  name            text not null check (char_length(name) between 2 and 120),
  kind            text not null check (kind in ('parent_teacher', 'three_way')),
  programme_ids   uuid[] not null default '{}',
  windows         jsonb not null,
  slot_min        int not null check (slot_min between 5 and 60),
  buffer_min      int not null default 0 check (buffer_min between 0 and 30),
  opens_at        timestamptz,
  closes_at       timestamptz,
  max_per_learner int check (max_per_learner is null or max_per_learner between 1 and 20),
  respect_timetable boolean not null default true,
  note            text check (char_length(note) <= 1000),
  state           text not null default 'draft' check (state in ('draft', 'open', 'closed', 'completed', 'cancelled')),
  created_by      text not null,
  created_at      timestamptz not null,
  updated_at      timestamptz not null,
  primary key (org_id, id),
  check (opens_at is null or closes_at is null or closes_at > opens_at)
);

create table k12_conference_teacher (
  org_id        uuid not null,
  conference_id uuid not null,
  teacher_id    text not null,
  room          text check (char_length(room) <= 80),
  meeting_url   text check (meeting_url ~ '^https://' and char_length(meeting_url) <= 500),
  primary key (org_id, conference_id, teacher_id),
  foreign key (org_id, conference_id) references k12_conference (org_id, id) on delete cascade,
  foreign key (org_id, teacher_id) references teacher (org_id, id)
);

create table k12_conference_slot (
  org_id         uuid not null,
  id             uuid not null,
  conference_id  uuid not null,
  teacher_id     text not null,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  state          text not null default 'open' check (state in ('open', 'blocked')),
  blocked_reason text check (char_length(blocked_reason) <= 200),
  source         text not null check (source in ('generated', 'manual')),
  primary key (org_id, id),
  unique (org_id, conference_id, teacher_id, starts_at),
  foreign key (org_id, conference_id, teacher_id) references k12_conference_teacher (org_id, conference_id, teacher_id),
  check (ends_at > starts_at)
);

create table k12_conference_booking (
  org_id          uuid not null,
  id              uuid not null,
  conference_id   uuid not null,
  slot_id         uuid not null,
  teacher_id      text not null,
  learner_id      text not null,
  booked_by_pid   text not null,
  booked_by_role  text not null check (booked_by_role in ('guardian', 'staff', 'teacher')),
  booked_by_name  text not null check (char_length(booked_by_name) between 1 and 120),
  channel         text not null check (channel in ('web', 'miniapp', 'staff')),
  mode            text not null default 'in_person' check (mode in ('in_person', 'online')),
  question        text check (char_length(question) <= 1000),
  state           text not null default 'booked' check (state in ('booked', 'checked_in', 'completed', 'no_show', 'cancelled')),
  cancel_reason   text check (char_length(cancel_reason) <= 300),
  cancelled_by    text,
  created_at      timestamptz not null,
  checked_in_at   timestamptz,
  completed_at    timestamptz,
  cancelled_at    timestamptz,
  shared_at       timestamptz,
  shared_by       text,
  primary key (org_id, id),
  foreign key (org_id, conference_id) references k12_conference (org_id, id),
  foreign key (org_id, slot_id) references k12_conference_slot (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, teacher_id) references teacher (org_id, id),
  check ((state = 'cancelled') = (cancelled_at is not null))
);
create unique index k12_conference_booking_slot on k12_conference_booking (org_id, slot_id)
  where state <> 'cancelled';
create unique index k12_conference_booking_pair on k12_conference_booking (org_id, conference_id, learner_id, teacher_id)
  where state <> 'cancelled';
create index k12_conference_booking_conf on k12_conference_booking (org_id, conference_id);

create table k12_conference_entry (
  org_id      uuid not null,
  id          uuid not null,
  booking_id  uuid not null,
  kind        text not null check (kind in ('note', 'parent_view', 'action')),
  body        text not null check (char_length(body) between 1 and 4000),
  shared      boolean not null default false,
  owner       text check (owner in ('school', 'family', 'learner')),
  due_on      date,
  done_at     timestamptz,
  author_pid  text not null,
  author_name text not null check (char_length(author_name) between 1 and 120),
  created_at  timestamptz not null,
  updated_at  timestamptz not null,
  hidden_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, booking_id) references k12_conference_booking (org_id, id),
  check (kind = 'action' or (owner is null and due_on is null and done_at is null))
);
create index k12_conference_entry_booking on k12_conference_entry (org_id, booking_id);

do $$ declare t text; begin
  foreach t in array array['k12_conference', 'k12_conference_teacher', 'k12_conference_slot',
                           'k12_conference_booking', 'k12_conference_entry'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update on %I to ogc_app', t);
  end loop;
end $$;
-- a teacher leaves a conference and unbooked slots are dropped when the grid shrinks
grant delete on k12_conference_teacher, k12_conference_slot to ogc_app;
