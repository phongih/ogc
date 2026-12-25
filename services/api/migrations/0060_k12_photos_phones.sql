-- K12-MB-3c (owner 25/12): students' photos and parents' phone numbers from ManageBac.
-- Photos are never stored: OGC keeps only the ManageBac avatar number and fetches the picture when
-- a staff member opens it. A school shows photos only once its administrator recorded the basis:
-- the photo consent parents sign in the school's enrolment agreement (kept, never changed); a staff
-- member can turn one student's photo off (a parent who withdrew).
alter table k12_student add column mb_photo text check (mb_photo ~ '^[0-9]{1,12}$');
alter table k12_student add column photo_off boolean not null default false;
grant update (mb_photo, photo_off) on k12_student to ogc_app;

create table k12_photo_basis (
  org_id      uuid not null,
  id          uuid not null,
  source      text not null check (char_length(source) between 1 and 200),
  recorded_by text not null,
  recorded_at timestamptz not null,
  primary key (org_id, id)
);
alter table k12_photo_basis enable row level security;
alter table k12_photo_basis force row level security;
create policy k12_photo_basis_tenant on k12_photo_basis using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_photo_basis from public;
grant select, insert on k12_photo_basis to ogc_app;

-- A parent's phone number from the school's records: shown masked; full to the parent, and to
-- staff or the homeroom teacher who asks to see it (each time audited).
create table k12_guardian_phone (
  org_id     uuid not null,
  guardian   text not null check (char_length(guardian) between 1 and 64),
  phone      text not null check (phone ~ '^\+?[0-9]{8,15}$'),
  source     text not null default 'managebac' check (source in ('managebac')),
  updated_at timestamptz not null,
  primary key (org_id, guardian)
);
alter table k12_guardian_phone enable row level security;
alter table k12_guardian_phone force row level security;
create policy k12_guardian_phone_tenant on k12_guardian_phone using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_guardian_phone from public;
grant select, insert, update, delete on k12_guardian_phone to ogc_app;
