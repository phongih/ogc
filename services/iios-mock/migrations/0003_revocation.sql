-- A2b-1b: revoked grant ids survive a restart (sign-out, operator revoke). A row is only needed
-- until the grant would have expired anyway; expired rows may be deleted.
create table iios_revoked_grant (
  jti        text primary key,
  expires_at timestamptz not null,
  revoked_at timestamptz not null default now()
);
create index iios_revoked_grant_expiry on iios_revoked_grant (expires_at);
