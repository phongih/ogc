-- K12-R-1 (owner 25/12): academic positions of an international K-12 school.
--  - academic_manager: everything academic in the school; appoints the coordinators (the school's
--    administrator appoints the academic manager);
--  - coordinator: one programme (PYP, MYP, DP…), or every GDPT 2018 programme (moet = true).
-- Held by a teacher or a staff member, on top of their account. Ending a position keeps its row.
create table k12_position (
  org_id       uuid not null,
  id           uuid not null,
  principal_id text not null check (char_length(principal_id) between 1 and 64),
  kind         text not null check (kind in ('academic_manager', 'coordinator')),
  programme_id uuid,
  moet         boolean not null default false,
  appointed_by text not null,
  appointed_at timestamptz not null,
  ended_by     text,
  ended_at     timestamptz,
  primary key (org_id, id),
  foreign key (org_id, programme_id) references k12_programme (org_id, id),
  check (
    (kind = 'academic_manager' and programme_id is null and not moet)
    or (kind = 'coordinator' and ((programme_id is null) <> (not moet)))
  )
);
-- one live position of a kind per person and programme
create unique index k12_position_live on k12_position (org_id, principal_id, kind, coalesce(programme_id::text, ''), moet)
  where ended_at is null;
alter table k12_position enable row level security;
alter table k12_position force row level security;
create policy k12_position_tenant on k12_position using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_position from public;
grant select, insert on k12_position to ogc_app;
grant update (ended_by, ended_at) on k12_position to ogc_app;
