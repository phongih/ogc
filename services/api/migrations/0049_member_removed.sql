-- Owner 24/12: "Gỡ quyền truy cập" ended a person's access (kernel grants, sign-in links, guardian
-- links) but the Members page still listed them — OGC's teacher / staff / learner rows stay (classes
-- and history point to them). The directory worker now also records the removal here, and the
-- Members page and the School pages leave removed people out. Nothing is deleted.
create table member_removed (
  org_id       uuid not null,
  principal_id text not null,
  removed_at   timestamptz not null default now(),
  primary key (org_id, principal_id)
);
alter table member_removed enable row level security;
alter table member_removed force row level security;
create policy member_removed_tenant on member_removed
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on member_removed from public;
grant select on member_removed to ogc_app;
