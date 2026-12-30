-- IB-1 (owner 30/12): IB Manager — a student's advisors by programme, after ManageBac's
-- "Assigning students to advisors" (help centre): DP homeroom, CAS, EE, TOK; MYP homeroom,
-- Community Engagement (Service as Action), Personal Project, Community Project; PYP homeroom,
-- Exhibition mentor. Read from ManageBac (homeroom, CAS, PP: what its API gives) and set in OGC;
-- what the school sets in OGC is never overwritten by ManageBac.
alter table k12_advisor drop constraint k12_advisor_role_check;
alter table k12_advisor add constraint k12_advisor_role_check
  check (role in ('homeroom', 'cas', 'ee', 'tok', 'ce', 'pp', 'cp', 'exhibition', 'advisor'));
alter table k12_advisor
  add column source     text not null default 'ogc' check (source in ('ogc', 'managebac')),
  add column updated_by text,
  add column updated_at timestamptz;
grant update (source, updated_by, updated_at) on k12_advisor to ogc_app;
