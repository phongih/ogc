-- Appearance (owner 20/12): a background and a light/dark theme. The organization sets a default
-- for everyone (principal_id = ''); each member may choose their own, which wins. A background is
-- a preset of the web catalog ({"kind":"preset","id":"…"}) or an uploaded image of this
-- organization ({"kind":"image","imageId":"…"}); null = inherit. Uploaded images live here, at
-- most 1.5 MB each, JPEG/PNG/WebP only (the API checks the bytes, not only the declared type).
create table appearance_setting (
  org_id       uuid not null,
  principal_id text not null check (length(principal_id) <= 200),
  background   jsonb check (background is null or (jsonb_typeof(background) = 'object' and pg_column_size(background) < 1024)),
  theme        text not null default 'system' check (theme in ('system', 'light', 'dark')),
  updated_by   text not null,
  updated_at   timestamptz not null default now(),
  primary key (org_id, principal_id)
);

create table appearance_image (
  org_id             uuid not null,
  id                 uuid not null,
  owner_principal_id text not null check (length(owner_principal_id) <= 200), -- '' = the organization's
  content_type       text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  bytes              bytea not null check (octet_length(bytes) between 1 and 1572864),
  sha256             text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by        text not null,
  created_at         timestamptz not null default now(),
  primary key (org_id, id)
);
create index appearance_image_owner on appearance_image (org_id, owner_principal_id);

alter table appearance_setting enable row level security;
alter table appearance_setting force row level security;
create policy appearance_setting_tenant on appearance_setting
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on appearance_setting from public;
grant select, insert, update, delete on appearance_setting to ogc_app;

alter table appearance_image enable row level security;
alter table appearance_image force row level security;
create policy appearance_image_tenant on appearance_image
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on appearance_image from public;
grant select, insert, delete on appearance_image to ogc_app;
