-- K12-MB-1 (owner 24/12, OGC-ADR-090): a school's ManageBac, read-only, and the structure taken from
-- it. The org admin stores a READ-ONLY ManageBac token (sealed with OGC_SECRETS_KEY like the SePay key,
-- ADR-055; a token that can write is refused). Staff with school:manage preview, then import, the
-- structure of the current and coming years — years and terms, holidays, subjects — into the OGC
-- programmes they match (IB PYP / MYP / DP; the MOET programmes ps / ms / hs → GDPT 2018). k12_ext
-- remembers which ManageBac id each OGC row came from, so importing again updates nothing twice.
-- No person is read or stored in this step (MB-2: teachers and classes; MB-3: students, parents).
create table k12_mb_connection (
  org_id      uuid primary key,
  host        text not null check (host in ('api.managebac.com', 'api.managebac.cn', 'api.us.managebac.com', 'api.managebac.us')),
  token_box   bytea not null check (octet_length(token_box) between 29 and 600),
  school_name text check (school_name is null or char_length(school_name) <= 120),
  grants      int not null default 0,
  set_by      text not null,
  set_at      timestamptz not null,
  last_import jsonb
);

create table k12_ext (
  org_id  uuid not null,
  source  text not null default 'managebac' check (source in ('managebac')),
  kind    text not null check (kind in ('programme', 'year', 'term', 'subject')),
  ext_id  text not null check (char_length(ext_id) between 1 and 64),
  ogc_id  uuid not null,
  primary key (org_id, source, kind, ext_id)
);
create index k12_ext_ogc on k12_ext (org_id, kind, ogc_id);

do $$
declare t text;
begin
  foreach t in array array['k12_mb_connection', 'k12_ext'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())',
      t || '_tenant', t);
    execute format('revoke all on %I from public', t);
  end loop;
end $$;
grant select, insert, update, delete on k12_mb_connection to ogc_app;
grant select, insert, update on k12_ext to ogc_app;

alter table k12_subject drop constraint if exists k12_subject_source_check;
alter table k12_subject add constraint k12_subject_source_check check (source in ('school', 'gdpt2018', 'managebac'));
grant update (label, starts_on, ends_on) on k12_term to ogc_app;
