-- QA-1b (owner 28/12): QA reports — a term's or a school year's measures frozen as they stood,
-- with QA's comment, for the coordinators and the academic manager. Insert-only: a report is
-- never changed or removed (a trigger refuses it); a later report compares with the one before.
create table k12_qa_report (
  org_id       uuid not null,
  id           uuid not null,
  programme_id uuid not null,
  scope        text not null check (scope in ('term', 'year')),
  year_id      uuid not null,
  term_id      uuid,
  label        text not null check (char_length(label) between 1 and 120),
  version      text not null,
  thresholds   jsonb not null,
  metrics      jsonb not null,
  note         text not null default '' check (char_length(note) <= 8000),
  created_by   text not null,
  created_at   timestamptz not null,
  primary key (org_id, id),
  check ((scope = 'term') = (term_id is not null)),
  foreign key (org_id, programme_id) references k12_programme (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create index k12_qa_report_programme on k12_qa_report (org_id, programme_id, created_at desc);
create function k12_qa_report_frozen() returns trigger language plpgsql as $$
begin
  raise exception 'a QA report is not changed: write a new one';
end $$;
create trigger k12_qa_report_frozen before update or delete on k12_qa_report
  for each row execute function k12_qa_report_frozen();
alter table k12_qa_report enable row level security;
alter table k12_qa_report force row level security;
create policy k12_qa_report_tenant on k12_qa_report using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_qa_report from public;
grant select, insert on k12_qa_report to ogc_app;
