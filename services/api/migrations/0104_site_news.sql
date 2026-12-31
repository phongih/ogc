-- WS-2 (owner 31/12): news on the school website. A post is a page of the site with a category,
-- a date shown, a cover, a short summary and a pin; its versions keep those too. Categories are
-- the school's own (at most 30).
create table site_category (
  org_id uuid not null,
  id     uuid not null,
  slug   text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name   jsonb not null,
  sort   int not null default 0,
  primary key (org_id, id),
  unique (org_id, slug)
);
alter table site_category enable row level security;
alter table site_category force row level security;
create policy site_category_tenant on site_category
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on site_category from public;
grant select, insert, update, delete on site_category to ogc_app;

alter table site_page
  add column kind text not null default 'page' check (kind in ('page', 'post')),
  add column category_id uuid,
  add column post_date date,
  add column cover jsonb,
  add column excerpt jsonb not null default '{"vi":"","en":""}',
  add column pinned boolean not null default false;
alter table site_page_version
  add column category_id uuid,
  add column post_date date,
  add column cover jsonb,
  add column excerpt jsonb not null default '{"vi":"","en":""}',
  add column pinned boolean not null default false;
create index site_page_posts on site_page (org_id, kind, post_date desc);
