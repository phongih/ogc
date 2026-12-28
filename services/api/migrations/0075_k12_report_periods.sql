-- RC-1 (owner 28/12): report periods and the homeroom comment. The academic manager sets each
-- period (its name, the term it reports, its dates — chosen later, owner 28/12 — and which parts
-- the card has); the cards gather the finalised term grades (K12-3c), attendance, the homeroom
-- teacher's comment. Approval, release to families and versions come with RC-2.
create table k12_report_period (
  org_id      uuid not null,
  id          uuid not null,
  year_id     uuid not null,
  term_id     uuid not null,
  label       text not null check (char_length(label) between 1 and 80),
  kind        text not null check (kind in ('interim', 'term', 'final')),
  seq         int not null default 1 check (seq between 1 and 20),
  closes_on   date,
  releases_on date,
  sections    jsonb not null default '{}',
  updated_by  text not null,
  updated_at  timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, term_id) references k12_term (org_id, id)
);
create table k12_report_comment (
  org_id     uuid not null,
  period_id  uuid not null,
  learner_id text not null,
  kind       text not null default 'homeroom' check (kind in ('homeroom')),
  comment    text not null check (char_length(comment) between 1 and 8000),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, period_id, learner_id, kind),
  foreign key (org_id, period_id) references k12_report_period (org_id, id)
);
do $$ declare t text; begin
  foreach t in array array['k12_report_period', 'k12_report_comment'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update on %I to ogc_app', t);
  end loop;
end $$;
grant delete on k12_report_comment to ogc_app;
