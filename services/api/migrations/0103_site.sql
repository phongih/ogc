-- WS-1 (owner 31/12, design doc OGC_Website_CMS_thiet_ke.md): the school's public website. One
-- site per organization (its address is the school's public address, PB-3); pages of typed blocks
-- (a draft document with a revision against overwrites); each publish is a fixed version that
-- visitors see; restoring copies an old version back into the draft. The server renders published
-- versions as HTML at /s/<school>/…; it never reads a draft for a visitor.
create table site (
  org_id     uuid primary key,
  settings   jsonb not null,
  updated_by text not null,
  updated_name text not null check (char_length(updated_name) <= 120),
  updated_at timestamptz not null
);
create table site_page (
  org_id      uuid not null,
  id          uuid not null,
  slug        text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  title       jsonb not null,
  description jsonb not null,
  share_image jsonb,
  doc         jsonb not null,
  rev         int not null default 1,
  version     int, -- the version visitors see (null: never published, or unpublished)
  changed     boolean not null default true, -- the draft differs from that version
  created_at  timestamptz not null,
  updated_by  text not null,
  updated_name text not null check (char_length(updated_name) <= 120),
  updated_at  timestamptz not null,
  primary key (org_id, id),
  unique (org_id, slug)
);
create table site_page_version (
  org_id      uuid not null,
  page_id     uuid not null,
  version     int not null,
  slug        text not null,
  title       jsonb not null,
  description jsonb not null,
  share_image jsonb,
  doc         jsonb not null,
  published_by text not null,
  published_name text not null check (char_length(published_name) <= 120),
  published_at timestamptz not null,
  primary key (org_id, page_id, version),
  foreign key (org_id, page_id) references site_page (org_id, id) on delete cascade
);
-- a published version is fixed
create function site_page_version_fixed() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then raise exception 'a published version is fixed'; end if;
  return old;
end $$;
create trigger site_page_version_fixed before update on site_page_version
  for each row execute function site_page_version_fixed();

do $$ declare t text; begin
  foreach t in array array['site', 'site_page', 'site_page_version'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
