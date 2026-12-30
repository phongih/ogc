-- Owner 30/12: "Remove access" must end access at once, sign-ins already made included (a grant
-- lives up to 8 hours; a learner stays a principal in the kernel). A blocked principal resolves to
-- nothing and gets no new grant. "Restore access" (reactivate_person) lifts the block; the e-mail
-- kept here is invited again.
create table iios_principal_block (
  org_id       uuid not null,
  principal_id text not null,
  email        text,
  blocked_at   timestamptz not null default now(),
  blocked_by   text not null,
  primary key (org_id, principal_id)
);
alter table iios_directory_request drop constraint iios_directory_request_kind_check;
alter table iios_directory_request add constraint iios_directory_request_kind_check
  check (kind in ('add_person','claim_guardian','add_class','set_class_teacher','add_to_class',
                  'add_to_class_many','remove_from_class','deactivate_person','reactivate_person',
                  'link_guardian_ogc','open_center','provision_org'));
