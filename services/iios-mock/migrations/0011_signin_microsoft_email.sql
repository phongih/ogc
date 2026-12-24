-- SI-1 (owner 24/12, OGC-ADR-086): sign in with Microsoft 365 and with a one-time code by e-mail,
-- for schools on Office 365 (no Google accounts). Invite first, as for Google (ADR-047): the first
-- sign-in whose e-mail matches an open invite binds the account; no invite, no account.
--  - Microsoft: only accounts of the Microsoft 365 tenants the organization registered (an e-mail
--    claim from another tenant is not trusted — "nOAuth"); the account is (tenant id, object id).
--  - E-mail code: 6 digits, 10 minutes, 5 tries; only an HMAC of the code is kept; it signs in to
--    the principal invited or already linked with that e-mail.
alter table iios_identity_link drop constraint iios_identity_link_provider_check;
alter table iios_identity_link add constraint iios_identity_link_provider_check
  check (provider in ('google', 'microsoft', 'email'));

create table iios_ms_tenant (
  org_id     uuid not null,
  tenant_id  uuid not null,
  domain     text not null check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  added_by   text not null,
  added_at   timestamptz not null default now(),
  primary key (org_id, tenant_id)
);

create table iios_email_code (
  email        text primary key check (email = lower(email) and position('@' in email) > 1),
  code_mac     text not null check (code_mac ~ '^[0-9a-f]{64}$'),
  expires_at   timestamptz not null,
  attempts     int not null default 0,
  sent_at      timestamptz not null,
  window_start timestamptz not null,
  sends        int not null default 1
);
