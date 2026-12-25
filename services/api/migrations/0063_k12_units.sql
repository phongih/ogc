-- K12-R-3 (owner 25/12): unit planners. A programme's template (its coordinator adjusts OGC's
-- starting one); a course's units written along it; the coordinator's comments on a unit.
create table k12_unit_template (
  org_id       uuid not null,
  programme_id uuid not null,
  template     jsonb not null,
  updated_by   text not null,
  updated_at   timestamptz not null,
  primary key (org_id, programme_id),
  foreign key (org_id, programme_id) references k12_programme (org_id, id)
);
create table k12_unit (
  org_id      uuid not null,
  id          uuid not null,
  course_ref  text not null,
  title       text not null check (char_length(title) between 1 and 120),
  position    int not null,
  weeks       int check (weeks between 1 and 52),
  answers     jsonb not null default '{}',
  revision    int not null default 1,
  created_by  text not null,
  updated_by  text not null,
  updated_by_name text not null,
  updated_at  timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, course_ref) references authored_course (org_id, ref) on delete cascade
);
create index k12_unit_course on k12_unit (org_id, course_ref, position);
create table k12_unit_comment (
  org_id   uuid not null,
  id       uuid not null,
  unit_id  uuid not null,
  by_id    text not null,
  by_name  text not null,
  body     text not null check (char_length(body) between 1 and 2000),
  at       timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, unit_id) references k12_unit (org_id, id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['k12_unit_template', 'k12_unit', 'k12_unit_comment'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
  end loop;
end $$;
grant select, insert, update, delete on k12_unit_template to ogc_app;
grant select, insert, update, delete on k12_unit to ogc_app;
grant select, insert, delete on k12_unit_comment to ogc_app;
