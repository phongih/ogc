-- AI-1 (owner 29/12): a school's attendance follow-up rules (Attendance Intelligence). One row a
-- school; no row: OGC's defaults (SNA's tardy procedure, proposed absence thresholds).
create table k12_attendance_rules (
  org_id     uuid primary key,
  tardy_window text not null check (tardy_window in ('term', 'ytd', '30d')),
  tardy_stage2 int not null check (tardy_stage2 between 1 and 50),
  tardy_stage3 int not null check (tardy_stage3 between 1 and 50),
  unexcused_intervention int not null check (unexcused_intervention between 1 and 100),
  absence_monitor int not null check (absence_monitor between 1 and 100),
  rate_concern numeric(4,1) not null check (rate_concern between 50 and 100),
  updated_by text not null,
  updated_by_name text not null,
  updated_at timestamptz not null,
  check (tardy_stage3 > tardy_stage2)
);
alter table k12_attendance_rules enable row level security;
alter table k12_attendance_rules force row level security;
create policy k12_attendance_rules_tenant on k12_attendance_rules
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_attendance_rules from public;
grant select, insert, update on k12_attendance_rules to ogc_app;
