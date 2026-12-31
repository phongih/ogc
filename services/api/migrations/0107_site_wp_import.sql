-- WS-9 (owner 31/12): import a WordPress site's news (posts, categories, their pictures) into the
-- website as drafts, and keep a 301 table from the old addresses to the new ones.
create table site_wp_import (
  org_id      uuid primary key,
  source      text not null check (char_length(source) <= 200),  -- https://origin
  api_mode    text not null check (api_mode in ('pretty', 'query')),
  lang        text not null check (lang in ('vi', 'en')),
  page        int not null default 1,
  total       int not null default 0,
  imported    int not null default 0,
  images      int not null default 0,
  warnings    jsonb not null default '[]',
  status      text not null check (status in ('running', 'done')),
  started_name text not null check (char_length(started_name) <= 120),
  started_at  timestamptz not null,
  updated_at  timestamptz not null
);
-- what came from WordPress (a re-run skips it)
create table site_wp_item (
  org_id   uuid not null,
  kind     text not null check (kind in ('post', 'category')),
  wp_id    bigint not null,
  local_id uuid not null,
  primary key (org_id, kind, wp_id)
);
-- a picture of the old site → the library image it became (null: could not be used)
create table site_wp_asset (
  org_id   uuid not null,
  src      text not null check (char_length(src) <= 1000),
  media_id uuid,
  reason   text check (char_length(reason) <= 40),
  primary key (org_id, src)
);
-- WS-9: old address (path of the old site) → a post or a news category of the website
create table site_redirect (
  org_id      uuid not null,
  from_path   text not null check (char_length(from_path) between 1 and 500 and from_path like '/%'),
  target_kind text not null check (target_kind in ('post', 'category')),
  target_id   uuid not null,
  source      text not null default 'wordpress',
  created_at  timestamptz not null,
  primary key (org_id, from_path)
);
do $$ declare t text; begin
  foreach t in array array['site_wp_import', 'site_wp_item', 'site_wp_asset', 'site_redirect'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
