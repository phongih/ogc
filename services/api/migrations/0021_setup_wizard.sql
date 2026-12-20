-- Setup wizards (OGC-ADR-051, owner 20/12): open a center, and (platform admin only) open an
-- organization. A wizard's answers are a DRAFT kept on the server, so it survives a closed tab or
-- another device; nothing real exists until the draft is opened (center) or provisioned (org).
-- Opening a center is applied by the directory worker (kernel first, then OGC as the owner role),
-- like every other directory change (ADR-049): ogc_app only reads the center tables.

-- A center's public details, filled by the wizard (existing centers keep empty values).
alter table center
  add column address   text not null default '' check (length(address) <= 200),
  add column phone     text not null default '' check (phone ~ '^[0-9 +().-]{0,20}$'),
  add column hours     text not null default '' check (length(hours) <= 120),
  add column opened_at timestamptz,
  add column opened_by text check (length(opened_by) <= 128);

-- Rooms of a center (for scheduling later). Names are unique within a center.
create table room (
  org_id    uuid not null,
  center_id text not null,
  name      text not null check (length(name) between 1 and 40),
  capacity  int  not null check (capacity between 1 and 200),
  primary key (org_id, center_id, name),
  foreign key (org_id, center_id) references center (org_id, id)
);

-- Who works at a center and as what. Data, not authority: what a person may do still comes from
-- their IIOS grant (a staff member's center grant is written by the worker in the kernel).
create table center_staff (
  org_id       uuid not null,
  center_id    text not null,
  principal_id text not null check (length(principal_id) between 1 and 128),
  duty         text not null check (duty in ('manager', 'staff', 'teacher')),
  primary key (org_id, center_id, principal_id),
  foreign key (org_id, center_id) references center (org_id, id)
);

-- Courses a center offers.
create table center_course (
  org_id    uuid not null,
  center_id text not null,
  course_id text not null,
  primary key (org_id, center_id, course_id),
  foreign key (org_id, center_id) references center (org_id, id),
  foreign key (org_id, course_id) references course (org_id, id)
);

-- Wizard drafts. kind 'center': an org admin opens a center in their organization. kind 'org': a
-- platform admin prepares a new organization; the draft lives in the platform admin's own
-- organization until it is provisioned on the VM (the kernel needs an operator step).
create table setup_draft (
  org_id       uuid not null,
  id           uuid not null,
  kind         text not null check (kind in ('center', 'org')),
  step         int  not null default 0 check (step between 0 and 20),
  data         jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 65536),
  state        text not null default 'draft' check (state in ('draft', 'submitted', 'done', 'discarded')),
  result       jsonb check (result is null or jsonb_typeof(result) = 'object'),
  created_by   text not null check (length(created_by) between 1 and 128),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  submitted_at timestamptz,
  primary key (org_id, id)
);
create index setup_draft_open on setup_draft (org_id, kind, updated_at desc) where state in ('draft', 'submitted');

do $$
declare t text;
begin
  foreach t in array array['room', 'center_staff', 'center_course', 'setup_draft'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select on %I to ogc_app', t);
  end loop;
end $$;
grant insert on setup_draft to ogc_app;
grant update (step, data, state, result, updated_at, submitted_at) on setup_draft to ogc_app;
