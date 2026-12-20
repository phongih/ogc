-- Moving backgrounds (owner 20/12): a member's "motion" choice (auto = play animated and video
-- backgrounds where it is reasonable; off = always still) and uploaded background videos —
-- MP4 or WebM, at most 15 MB, with an optional JPEG poster (shown on phones, with reduced motion,
-- or while the video loads). The organization's videos have owner_principal_id = ''.
alter table appearance_setting add column motion text not null default 'auto' check (motion in ('auto', 'off'));

create table appearance_video (
  org_id             uuid not null,
  id                 uuid not null,
  owner_principal_id text not null check (length(owner_principal_id) <= 200),
  content_type       text not null check (content_type in ('video/mp4', 'video/webm')),
  bytes              bytea not null check (octet_length(bytes) between 1 and 15728640),
  poster             bytea check (poster is null or octet_length(poster) between 1 and 524288),
  sha256             text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by        text not null,
  created_at         timestamptz not null default now(),
  primary key (org_id, id)
);
create index appearance_video_owner on appearance_video (org_id, owner_principal_id);

alter table appearance_video enable row level security;
alter table appearance_video force row level security;
create policy appearance_video_tenant on appearance_video
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on appearance_video from public;
grant select, insert, delete on appearance_video to ogc_app;
grant update (poster) on appearance_video to ogc_app;
