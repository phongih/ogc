-- WS-9b (owner 31/12, after a check of the school's real WordPress site: 1185 posts in Vietnamese,
-- English and Korean, 32 categories): pictures on the school's Shared Drive instead of the DB,
-- the categories to import (merged by name), posts in another language left out.
create table site_drive_image (
  org_id       uuid not null,
  id           uuid not null,
  file_id      text not null check (char_length(file_id) <= 200),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size         int not null check (size > 0),
  sha256       text not null check (char_length(sha256) = 64),
  created_at   timestamptz not null,
  primary key (org_id, id)
);
alter table site_drive_image enable row level security;
alter table site_drive_image force row level security;
create policy site_drive_image_tenant on site_drive_image
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on site_drive_image from public;
grant select, insert, update, delete on site_drive_image to ogc_app;

alter table site_wp_asset add column drive_image uuid;
alter table site_wp_import
  add column skipped    int not null default 0,
  add column image_mode text not null default 'covers' check (image_mode in ('none', 'covers', 'all')),
  add column cats       jsonb not null default '[]';
