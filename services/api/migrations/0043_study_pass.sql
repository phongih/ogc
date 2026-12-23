-- PB-4 (owner 23/12): a visitor who enquires about a FREE course starts learning at once, with no
-- account. The enquiry hands the browser a random pass (only its SHA-256 is stored); the pass
-- opens that one course's published lessons. Progress stays in the visitor's browser — no XP,
-- no learner record, no personal data beyond the enquiry itself (the Admissions lead).
create table study_pass (
  org_id     uuid not null,
  id         uuid not null,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  course_ref text not null,
  lead_id    text not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (org_id, id),
  unique (token_hash),
  foreign key (org_id, lead_id) references lead (org_id, id)
);
alter table study_pass enable row level security;
alter table study_pass force row level security;
create policy study_pass_tenant on study_pass using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on study_pass from public;
grant select, insert on study_pass to ogc_app;
