-- AV-1 (owner 22/12): each member's own avatar. Adults (staff, teachers, parents) may upload a
-- small square photo or pick a drawn character; learners (children) pick a drawn character only —
-- no photos of children are kept. One row per member; removing it brings back the initials.
create table member_avatar (
  org_id       uuid not null,
  principal_id text not null,
  role         text not null check (role in ('staff', 'teacher', 'guardian', 'learner')),
  preset       text check (preset ~ '^[a-z]{2,16}$'),
  content_type text check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  bytes        bytea check (octet_length(bytes) <= 65536),
  updated_at   timestamptz not null,
  primary key (org_id, principal_id),
  check ((preset is not null) <> (bytes is not null)),
  check (bytes is null or content_type is not null),
  check (role <> 'learner' or bytes is null)
);
alter table member_avatar enable row level security;
alter table member_avatar force row level security;
create policy member_avatar_tenant on member_avatar
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on member_avatar from public;
grant select, insert, update, delete on member_avatar to ogc_app;
