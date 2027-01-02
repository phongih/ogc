-- PTC-2 (owner 02/01/2027): e-mails to families about parent–teacher conferences — an invitation
-- to book (families of invited students without a booking), the booking's confirmation, its
-- cancellation, a reminder the day before, and "the teacher sent you notes" (never the notes).
-- The API queues; the conference mail worker (IIOS env: the mailbox; owner role) sends. The queue
-- keeps ids only: addresses are looked up in IIOS when sending, never stored here.
alter table k12_conference add column notify_email boolean not null default true;
alter table k12_conference add column invited_at timestamptz;

create table k12_conference_mail (
  org_id        uuid not null,
  id            uuid not null,
  conference_id uuid not null,
  booking_id    uuid,
  kind          text not null check (kind in ('invite', 'confirm', 'cancel', 'reminder', 'notes')),
  guardian_pid  text not null,
  learner_ids   text[] not null default '{}',
  state         text not null default 'queued' check (state in ('queued', 'sent', 'skipped', 'failed')),
  reason        text check (char_length(reason) <= 60),
  attempts      int not null default 0,
  next_at       timestamptz not null,
  created_at    timestamptz not null,
  sent_at       timestamptz,
  primary key (org_id, id),
  foreign key (org_id, conference_id) references k12_conference (org_id, id),
  foreign key (org_id, booking_id) references k12_conference_booking (org_id, id),
  check ((kind = 'invite') = (booking_id is null))
);
-- one waiting mail of a kind per family and booking (or conference, for invitations)
create unique index k12_conference_mail_once on k12_conference_mail
  (org_id, coalesce(booking_id, conference_id), kind, guardian_pid) where state = 'queued';
create index k12_conference_mail_due on k12_conference_mail (next_at) where state = 'queued';
create index k12_conference_mail_conf on k12_conference_mail (org_id, conference_id);

-- not forced: the worker (owner role) reads the queue of every organization, like notify_outbox
alter table k12_conference_mail enable row level security;
create policy k12_conference_mail_tenant on k12_conference_mail
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_conference_mail from public;
grant select, insert on k12_conference_mail to ogc_app;
