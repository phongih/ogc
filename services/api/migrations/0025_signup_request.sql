-- Self sign-up for a trial (OGC-ADR-057, owner 20/12). A school asks on the public /signup page,
-- signed in with Google (IIOS verifies the token; OGC keeps the verified e-mail and Google's
-- account id). The request lives in the OGC Platform organization. A super admin approves it with
-- one click: OGC queues `provision_org` in IIOS with the super admin's own grant; the directory
-- worker opens the school (kernel login, directory, 1 center, admin invite, a 14-day trial
-- customer) and marks the request provisioned. Nothing exists for the school before approval.
create table signup_request (
  org_id         uuid not null,
  id             uuid not null,
  state          text not null default 'pending'
                   check (state in ('pending', 'approved', 'provisioned', 'rejected', 'failed')),
  google_sub     text not null check (length(google_sub) between 1 and 255),
  email          text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  contact_name   text not null check (length(contact_name) between 2 and 120),
  phone          text not null check (phone ~ '^[0-9 +().-]{8,20}$'),
  org_name       text not null check (length(org_name) between 2 and 80),
  center_name    text not null check (length(center_name) between 2 and 80),
  center_address text not null default '' check (length(center_address) <= 200),
  learners_hint  int check (learners_hint between 0 and 100000),
  note           text not null default '' check (length(note) <= 500),
  terms_version  text not null check (length(terms_version) between 1 and 40),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  decided_by     text check (length(decided_by) <= 128),
  decided_at     timestamptz,
  reject_reason  text check (length(reject_reason) <= 300),
  iios_request   text check (length(iios_request) <= 40),
  new_org_id     uuid,
  error          text check (length(error) <= 300),
  primary key (org_id, id)
);
-- one open request per e-mail (pending or approved and not yet provisioned)
create unique index signup_request_open on signup_request (org_id, email) where state in ('pending', 'approved');
create index signup_request_recent on signup_request (org_id, created_at desc);

alter table signup_request enable row level security;
alter table signup_request force row level security;
create policy signup_request_tenant on signup_request using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on signup_request from public;
grant select, insert on signup_request to ogc_app;
grant update (state, decided_by, decided_at, reject_reason, iios_request, new_org_id, error, updated_at) on signup_request to ogc_app;

-- Super admins are told about a new request in their notifications (ADR-055's staff notices).
alter table staff_notice drop constraint staff_notice_kind_check;
alter table staff_notice add constraint staff_notice_kind_check
  check (kind in ('payment_received', 'payment_to_check', 'signup_request'));
