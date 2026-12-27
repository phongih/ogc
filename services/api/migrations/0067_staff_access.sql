-- AR-2 (owner 27/12): a staff member's department roles. No row: a staff member from before AR-2
-- (full access until the administrator assigns roles). Empty roles: "Basic". IIOS holds the policy
-- that follows from them (OGC asks it to attach; IIOS decides). Campus-scoped roles use `centers`.
create table staff_access (
  org_id       uuid not null,
  principal_id text not null check (char_length(principal_id) between 1 and 64),
  roles        text[] not null default '{}',
  centers      text[] not null default '{}',
  policy_ref   text,
  updated_by   text not null,
  updated_at   timestamptz not null,
  primary key (org_id, principal_id)
);
alter table staff_access enable row level security;
alter table staff_access force row level security;
create policy staff_access_tenant on staff_access using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on staff_access from public;
grant select, insert, update, delete on staff_access to ogc_app;
