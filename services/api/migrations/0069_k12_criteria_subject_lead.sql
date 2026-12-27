-- CP-1 (owner 27/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §2.1, §3).
--
-- 1. Assessment criteria of a subject: units, tasks and the gradebook refer to them, never copy
--    their text. MYP: A–D, levels 0–8 (official IB criterion names only, no guide text); PYP:
--    Scope & Sequence strands on the 5-level scale; DP: assessment components, grades 1–7.
create table k12_criterion (
  org_id     uuid not null,
  id         uuid not null,
  subject_id uuid not null,
  code       text not null check (char_length(code) between 1 and 12),
  name       text not null check (char_length(name) between 1 and 120),
  scale      text not null check (scale in ('myp_0_8', 'pyp_5', 'dp_1_7', 'letter_a_e')),
  sort       int not null default 0,
  source     text not null default 'school' check (source in ('school', 'ib_myp')),
  active     boolean not null default true,
  updated_by text not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, subject_id) references k12_subject (org_id, id)
);
-- one live criterion per code in a subject
create unique index k12_criterion_code on k12_criterion (org_id, subject_id, upper(code)) where active;
alter table k12_criterion enable row level security;
alter table k12_criterion force row level security;
create policy k12_criterion_tenant on k12_criterion using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_criterion from public;
grant select, insert on k12_criterion to ogc_app;
grant update (code, name, scale, sort, active, updated_by, updated_at) on k12_criterion to ogc_app;

-- 2. Subject Lead: one subject group (the subjects' group name) or one subject, in a programme.
--    A coordinator of the programme (or the academic manager, the administrator) appoints them;
--    a person may lead several.
alter table k12_position add column subject_id uuid, add column subject_group text
  check (subject_group is null or char_length(subject_group) between 1 and 80);
alter table k12_position add foreign key (org_id, subject_id) references k12_subject (org_id, id);
alter table k12_position drop constraint k12_position_kind, drop constraint k12_position_shape;
alter table k12_position
  add constraint k12_position_kind check (kind in ('academic_manager', 'coordinator', 'qa', 'subject_lead')),
  add constraint k12_position_shape check (
    (kind in ('academic_manager', 'qa') and programme_id is null and not moet
       and subject_id is null and subject_group is null)
    or (kind = 'coordinator' and ((programme_id is null) <> (not moet))
       and subject_id is null and subject_group is null)
    or (kind = 'subject_lead' and programme_id is not null and not moet
       and ((subject_id is null) <> (subject_group is null)))
  );
drop index k12_position_live;
create unique index k12_position_live on k12_position (
  org_id, principal_id, kind, coalesce(programme_id::text, ''), moet,
  coalesce(subject_id::text, ''), coalesce(lower(subject_group), '')
) where ended_at is null;
