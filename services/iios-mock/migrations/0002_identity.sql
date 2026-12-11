-- OGC-ADR-047 §3: identity links (who signs in as which principal). Invite first; no
-- self-registration. Membership and role stay in the directory (kernel or seed).

create table iios_identity_invite (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null,
  principal_id text not null,
  email        text not null check (email = lower(email) and position('@' in email) > 1),
  invited_by   text not null,
  invited_at   timestamptz not null default now(),
  consumed_at  timestamptz
);
-- At most one open invite per principal; lookups by e-mail at sign-in.
create unique index iios_identity_invite_open on iios_identity_invite (org_id, principal_id)
  where consumed_at is null;
create index iios_identity_invite_email on iios_identity_invite (org_id, email)
  where consumed_at is null;

create table iios_identity_link (
  provider     text not null check (provider in ('google')),
  subject      text not null,
  org_id       uuid not null,
  principal_id text not null,
  email        text not null,
  linked_at    timestamptz not null default now(),
  primary key (provider, subject, org_id),
  unique (org_id, principal_id)
);
