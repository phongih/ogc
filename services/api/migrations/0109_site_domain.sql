-- WS-4 (owner 31/12): a school's own domain for its website (sna.edu.vn, www.sna.edu.vn).
-- A domain is the school's once a TXT record proves it (`_ogc.<host>` = `ogc-site-verification=<token>`);
-- until then several schools may have typed the same name (nobody can squat on a name by typing it
-- first), and only one may hold it verified. The website answers on a verified domain (by Host);
-- the primary one becomes the address of the site (canonical, sitemap, RSS, sharing, and
-- /s/<school> moves there with a 301).
create table site_domain (
  org_id      uuid not null,
  host        text not null check (
    char_length(host) between 4 and 253
    and host ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$'
  ),
  token       text not null check (char_length(token) between 16 and 64),
  verified_at timestamptz,
  is_primary  boolean not null default false,
  created_at  timestamptz not null,
  primary key (org_id, host),
  check (not is_primary or verified_at is not null)
);
-- one school per verified name; one primary domain per school
create unique index site_domain_verified_host on site_domain (host) where verified_at is not null;
create unique index site_domain_one_primary on site_domain (org_id) where is_primary;
alter table site_domain enable row level security;
alter table site_domain force row level security;
-- visitors are routed by Host before any school is in scope: the verified names are public anyway
create policy site_domain_lookup on site_domain for select using (true);
create policy site_domain_add on site_domain for insert with check (org_id = ogc_current_org());
create policy site_domain_change on site_domain for update
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
create policy site_domain_remove on site_domain for delete using (org_id = ogc_current_org());
revoke all on site_domain from public;
grant select, insert, update, delete on site_domain to ogc_app;
