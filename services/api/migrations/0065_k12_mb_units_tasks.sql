-- K12-MB-4 (owner 26/12): ManageBac units and coursework, read only, ManageBac stays the source.
--  - one Course Studio course per subject (and grade) holds that subject's ManageBac units; classes
--    using a unit follow the course (k12_class_course) unless their teachers chose another;
--  - a ManageBac unit is read-only in OGC (source 'managebac'): its title, start, weeks and planner
--    content come back every sync; coordinators still comment; teachers may add OGC units;
--  - coursework: each class's published tasks (title, kind, category, due date, notes). Grades wait
--    for the gradebook (K12-3).
create table k12_mb_course (
  org_id     uuid not null,
  subject_id uuid not null,
  grade_id   uuid,
  course_ref text not null,
  foreign key (org_id, course_ref) references authored_course (org_id, ref) on delete cascade,
  foreign key (org_id, subject_id) references k12_subject (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id)
);
create unique index k12_mb_course_place on k12_mb_course
  (org_id, subject_id, coalesce(grade_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table k12_unit
  add column source text not null default 'ogc' check (source in ('ogc', 'managebac')),
  add column ext_id text,
  add column ext_updated text,
  add column detail_at timestamptz,
  add column starts_on date,
  add column extra jsonb,
  add column archived_at timestamptz,
  add column seen_run text,
  add check ((source = 'managebac') = (ext_id is not null));
create unique index k12_unit_ext on k12_unit (org_id, ext_id) where ext_id is not null;

-- the classes that use a ManageBac unit (this year's classes only)
create table k12_unit_class (
  org_id   uuid not null,
  unit_id  uuid not null,
  class_id text not null,
  primary key (org_id, unit_id, class_id),
  foreign key (org_id, unit_id) references k12_unit (org_id, id) on delete cascade,
  foreign key (org_id, class_id) references class (org_id, id) on delete cascade
);
create index k12_unit_class_class on k12_unit_class (org_id, class_id);

create table k12_task (
  org_id     uuid not null,
  id         uuid not null,
  class_id   text not null,
  source     text not null default 'managebac' check (source in ('managebac')),
  ext_id     text not null,
  title      text not null check (length(title) between 1 and 300),
  kind       text not null check (kind in ('formative', 'summative', 'other')),
  category   text,
  due_at     timestamptz,
  notes      text check (length(notes) <= 8000),
  fetched_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, class_id) references class (org_id, id) on delete cascade
);
create unique index k12_task_ext on k12_task (org_id, ext_id);
create index k12_task_class on k12_task (org_id, class_id, due_at);

do $$
declare t text;
begin
  foreach t in array array['k12_mb_course', 'k12_unit_class', 'k12_task'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
  end loop;
end $$;
grant select, insert, update, delete on k12_mb_course to ogc_app;
grant select, insert, update, delete on k12_unit_class to ogc_app;
grant select, insert, update, delete on k12_task to ogc_app;
