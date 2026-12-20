-- OGC-ADR-057: organizations opened from a trial sign-up are provisioned by the directory worker
-- (the only holder of the kernel's bootstrap password). Each new organization's kernel login is
-- recorded here so the running IIOS picks it up without a restart (it reads this table every
-- few seconds). Same secrets the service already receives in its environment for the first ones.
create table iios_kernel_org (
  org_id   uuid primary key,
  role     text not null unique check (role ~ '^iios_app_o_[a-z][a-z0-9_]{0,20}$'),
  password text not null check (length(password) between 32 and 128),
  key_b64  text not null check (length(key_b64) between 40 and 100),
  added_at timestamptz not null default now()
);

alter table iios_directory_request drop constraint iios_directory_request_kind_check;
alter table iios_directory_request add constraint iios_directory_request_kind_check
  check (kind in ('add_person','add_class','set_class_teacher','add_to_class','remove_from_class',
                  'deactivate_person','link_guardian_ogc','open_center','provision_org'));
