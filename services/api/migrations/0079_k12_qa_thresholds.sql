-- QA-1a (owner 28/12): versioned QA thresholds for terms. A version takes effect from a date and
-- is never changed once in force (a later version replaces it from its own date), so each term is
-- measured with the thresholds of its first day and terms stay comparable. Without a version the
-- design doc's proposal applies (contracts QA_PERIOD_THRESHOLDS).
create table k12_qa_threshold (
  org_id     uuid not null,
  version    text not null check (char_length(version) between 1 and 40),
  from_date  date not null,
  vals       jsonb not null,
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, version),
  unique (org_id, from_date)
);
alter table k12_qa_threshold enable row level security;
alter table k12_qa_threshold force row level security;
create policy k12_qa_threshold_tenant on k12_qa_threshold using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_qa_threshold from public;
grant select, insert, update, delete on k12_qa_threshold to ogc_app;
