-- Z-1 (owner 22/12, OGC-ADR-067): reminders by Zalo — ZBS template messages sent by phone number
-- from OGC's own Official Account. Recipients are guardians and learners aged 16 or over, only
-- with consent and their phone on record here; each person chooses which events they get and may
-- turn it off. Events: a new letter, a course due soon or overdue, tuition due soon, a schedule
-- change (a session moved, a make-up booked).
--
-- Both tables enable RLS for ogc_app but are NOT forced: the notify worker connects as the owner
-- role (like the directory worker) and must list every organization with contacts and every queued
-- message across organizations. It scans each organization's own tables with app.org_id set.

create table notify_contact (
  org_id         uuid not null,
  principal_id   text not null check (length(principal_id) between 1 and 200),
  role           text not null check (role in ('guardian', 'learner')),
  name           text not null check (length(name) between 1 and 120),
  -- E.164 without "+", Viet Nam mobile: 84 and 9 digits
  phone          text not null check (phone ~ '^84[1-9][0-9]{8}$'),
  events         text[] not null default array['letter', 'course_due', 'tuition_due', 'schedule_change']
                   check (events <@ array['letter', 'course_due', 'tuition_due', 'schedule_change']),
  consent_at     timestamptz not null,
  -- 'self' when the person agreed in OGC; otherwise how staff got it (paper, zalo, in_person, phone)
  consent_method text not null check (consent_method in ('self', 'paper', 'zalo', 'in_person', 'phone')),
  consent_by     text not null,
  -- a learner gets messages only when staff confirmed they are 16 or over
  age16_by       text,
  opted_out_at   timestamptz,
  updated_at     timestamptz not null,
  primary key (org_id, principal_id),
  check (role = 'guardian' or age16_by is not null)
);

create table notify_outbox (
  org_id        uuid not null,
  id            bigint generated always as identity,
  principal_id  text not null,
  phone         text not null,
  event         text not null check (event in ('letter', 'course_due', 'tuition_due', 'schedule_change')),
  data          jsonb not null,
  dedupe        text not null check (length(dedupe) between 1 and 200),
  status        text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts      int not null default 0,
  next_try_at   timestamptz not null,
  last_error    text,
  zalo_msg_id   text,
  created_at    timestamptz not null,
  sent_at       timestamptz,
  primary key (org_id, id),
  unique (org_id, principal_id, dedupe)
);
create index notify_outbox_due on notify_outbox (next_try_at) where status = 'queued';
create index notify_outbox_recent on notify_outbox (org_id, created_at desc);

alter table notify_contact enable row level security;
alter table notify_outbox enable row level security;
create policy notify_contact_tenant on notify_contact
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
create policy notify_outbox_tenant on notify_outbox
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on notify_contact, notify_outbox from public;
grant select, insert, update on notify_contact to ogc_app;
grant select, insert on notify_outbox to ogc_app;
