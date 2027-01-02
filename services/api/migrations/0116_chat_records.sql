-- CH-2 (owner 02/01/2027): records made in a staff conversation — /action, /decision, /meeting,
-- /poll. Each is a message of its own kind (its body a short plain summary, for the list and
-- search); the card always reads the record's current state. Members of the conversation only.
--  - action: an assignee in the conversation, a due date, a priority, a status; the creator and
--    the assignee change it. May carry out a decision, or follow a meeting.
--  - decision: proposed → agreed by its owner (then in the conversation's register), or withdrawn.
--  - meeting: a time, a room or an online link; members answer yes / no / maybe; minutes; cancel.
--  - poll: 2–10 options, one or several, anonymous or not, results after voting, a closing time.
-- Audits keep ids, never the words. An anonymous poll's votes keep the voter only so each votes
-- once; no answer ever names them.
alter table chat_message drop constraint chat_message_kind_check;
alter table chat_message add constraint chat_message_kind_check
  check (kind in ('text', 'announcement', 'action', 'decision', 'meeting', 'poll'));

create table chat_meeting (
  org_id      uuid not null,
  id          uuid not null,
  thread_id   uuid not null,
  message_id  uuid not null,
  title       text not null check (char_length(title) between 1 and 200),
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  location    text check (char_length(location) <= 200),
  join_url    text check (join_url ~ '^https://' and char_length(join_url) <= 500),
  notes       text check (char_length(notes) <= 10000),
  notes_by    text,
  notes_at    timestamptz,
  creator_pid text not null,
  created_at  timestamptz not null,
  cancelled_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, message_id) references chat_message (org_id, id),
  foreign key (org_id, thread_id) references chat_thread (org_id, id),
  check (ends_at > starts_at)
);
create index chat_meeting_when on chat_meeting (org_id, starts_at);

create table chat_meeting_rsvp (
  org_id       uuid not null,
  meeting_id   uuid not null,
  principal_id text not null,
  answer       text not null check (answer in ('yes', 'no', 'maybe')),
  at           timestamptz not null,
  primary key (org_id, meeting_id, principal_id),
  foreign key (org_id, meeting_id) references chat_meeting (org_id, id)
);

create table chat_decision (
  org_id      uuid not null,
  id          uuid not null,
  thread_id   uuid not null,
  message_id  uuid not null,
  title       text not null check (char_length(title) between 1 and 250),
  decision    text check (char_length(decision) <= 4000),
  context     text check (char_length(context) <= 2000),
  owner_pid   text not null,
  creator_pid text not null,
  status      text not null default 'proposed' check (status in ('proposed', 'agreed', 'withdrawn')),
  agreed_at   timestamptz,
  meeting_id  uuid,
  created_at  timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, message_id) references chat_message (org_id, id),
  foreign key (org_id, thread_id) references chat_thread (org_id, id),
  foreign key (org_id, meeting_id) references chat_meeting (org_id, id)
);

create table chat_action (
  org_id         uuid not null,
  id             uuid not null,
  thread_id      uuid not null,
  message_id     uuid not null,
  title          text not null check (char_length(title) between 1 and 300),
  detail         text check (char_length(detail) <= 2000),
  assignee_pid   text not null,
  creator_pid    text not null,
  due_on         date,
  priority       text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status         text not null default 'not_started'
                 check (status in ('not_started', 'in_progress', 'blocked', 'done', 'cancelled')),
  blocked_reason text check (char_length(blocked_reason) <= 500),
  decision_id    uuid,
  meeting_id     uuid,
  created_at     timestamptz not null,
  updated_at     timestamptz not null,
  done_at        timestamptz,
  primary key (org_id, id),
  foreign key (org_id, message_id) references chat_message (org_id, id),
  foreign key (org_id, thread_id) references chat_thread (org_id, id),
  foreign key (org_id, decision_id) references chat_decision (org_id, id),
  foreign key (org_id, meeting_id) references chat_meeting (org_id, id)
);
create index chat_action_assignee on chat_action (org_id, assignee_pid, status);

create table chat_poll (
  org_id       uuid not null,
  id           uuid not null,
  thread_id    uuid not null,
  message_id   uuid not null,
  question     text not null check (char_length(question) between 1 and 300),
  options      jsonb not null check (jsonb_typeof(options) = 'array'
                 and jsonb_array_length(options) between 2 and 10),
  multi        boolean not null default false,
  anonymous    boolean not null default false,
  hide_results boolean not null default false,
  closes_at    timestamptz,
  closed_at    timestamptz,
  creator_pid  text not null,
  created_at   timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, message_id) references chat_message (org_id, id),
  foreign key (org_id, thread_id) references chat_thread (org_id, id)
);

create table chat_poll_vote (
  org_id       uuid not null,
  poll_id      uuid not null,
  principal_id text not null,
  choices      int[] not null check (cardinality(choices) between 1 and 10),
  at           timestamptz not null,
  primary key (org_id, poll_id, principal_id),
  foreign key (org_id, poll_id) references chat_poll (org_id, id)
);

do $$ declare t text; begin
  foreach t in array array['chat_meeting', 'chat_meeting_rsvp', 'chat_decision', 'chat_action',
                           'chat_poll', 'chat_poll_vote'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update on %I to ogc_app', t);
  end loop;
end $$;
