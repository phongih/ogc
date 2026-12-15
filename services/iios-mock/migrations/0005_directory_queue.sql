-- OGC-ADR-049: user management from the UI. The web app only QUEUES directory changes; a worker on
-- the VM (the only holder of the kernel's bootstrap password) validates and applies them.
create table iios_directory_request (
  id           bigserial primary key,
  org_id       uuid not null,
  kind         text not null check (kind in ('add_person','add_class','set_class_teacher','add_to_class',
                                              'remove_from_class','deactivate_person','link_guardian_ogc')),
  payload      jsonb not null,
  requested_by text not null,
  state        text not null default 'pending' check (state in ('pending','applied','rejected')),
  error        text,
  created_at   timestamptz not null default now(),
  done_at      timestamptz
);
create index iios_directory_request_pending on iios_directory_request (id) where state = 'pending';
create index iios_directory_request_org on iios_directory_request (org_id, id desc);

-- A guardian's claimed children, waiting for a staff member of ANOTHER person to verify them in
-- the kernel (authz.verify_guardian_link, D-14). Until then the guardian sees nothing of the child.
create table iios_guardian_claim (
  org_id      uuid not null,
  guardian    text not null,
  learner     text not null,
  guardian_name text not null default '',
  claimed_by  text not null,
  claimed_at  timestamptz not null default now(),
  verified_at timestamptz,
  verified_by text,
  primary key (org_id, guardian, learner)
);
