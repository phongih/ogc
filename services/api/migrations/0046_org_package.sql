-- PK-0 (owner 23/12, OGC-ADR-083): OGC is sold as education packages — Language School today,
-- K-12 next. Which packages a school has is OGC's commercial record, kept in the OGC Platform
-- organization (like biz_customer): org_id = the platform organization, customer_org = the school.
-- A school reads its own row; a school with no row has the Language School package.
create table org_package (
  org_id       uuid not null,
  customer_org uuid not null,
  packages     text[] not null
               check (cardinality(packages) between 1 and 4
                      and packages <@ array['language_school', 'k12']),
  updated_by   text not null,
  updated_at   timestamptz not null,
  primary key (org_id, customer_org)
);
alter table org_package enable row level security;
alter table org_package force row level security;
create policy org_package_tenant on org_package using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on org_package from public;
grant select, insert on org_package to ogc_app;
grant update (packages, updated_by, updated_at) on org_package to ogc_app;
