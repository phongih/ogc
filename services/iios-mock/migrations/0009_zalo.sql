-- Sign-in with Zalo (OGC-ADR-059). Zalo gives no e-mail, so a Zalo account is linked to a principal
-- by a one-time code the center sends (only its SHA-256 is kept). One Zalo account per principal
-- per organization; a principal may also keep its Google link.
create table iios_zalo_code (
  code_hash    text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  org_id       uuid not null,
  principal_id text not null,
  created_by   text not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  consumed_at  timestamptz
);
create index iios_zalo_code_open on iios_zalo_code (org_id, principal_id) where consumed_at is null;

create table iios_zalo_link (
  subject      text not null check (subject ~ '^[0-9]{1,40}$'),
  org_id       uuid not null,
  principal_id text not null,
  name         text,
  linked_at    timestamptz not null default now(),
  primary key (subject, org_id),
  unique (org_id, principal_id)
);
