-- Course covers and the school's image library (owner 21/12, C-1).
-- A cover is presentation, not versioned content: {"kind":"image","imageId":…} (an image below)
-- or {"kind":"unsplash",…} (an Unsplash photo shown from Unsplash, with its credit). null = none.
alter table authored_course
  add column cover jsonb check (cover is null or (jsonb_typeof(cover) = 'object' and pg_column_size(cover) < 2048));

-- The school's image library: JPEG / PNG / WebP up to 1.5 MB, checked by their bytes. Every member
-- of the organization may see them (learners see course covers); course authors add them.
create table media_image (
  org_id        uuid not null,
  id            uuid not null,
  content_type  text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  bytes         bytea not null check (octet_length(bytes) between 1 and 1572864),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by   text not null check (length(uploaded_by) <= 200),
  created_at    timestamptz not null default now(),
  primary key (org_id, id)
);

alter table media_image enable row level security;
alter table media_image force row level security;
create policy media_image_tenant on media_image
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on media_image from public;
grant select, insert, delete on media_image to ogc_app;

-- authored_course grants updates column by column (0009): add the cover.
grant update (cover) on authored_course to ogc_app;
