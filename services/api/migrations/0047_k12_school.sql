-- K12-1 (owner 23/12, OGC-ADR-084): the school model of the K-12 package, learnt from EduOS
-- (ManageBac-synced IB school) — programmes and their grades, school years and terms per
-- programme, subjects, the K-12 student record, a student's enrolment in a programme for a year
-- (a student may follow two programmes at once: one row each), homeroom classes with their form
-- teacher (Vietnamese style, 6A1) AND per-student advisors (homeroom / CAS / PP, ManageBac style),
-- subject classes linked to a year, a subject and a grade with several teachers, and the
-- year-end promotion log. Every table is tenant-scoped under row-level security like the rest.
-- No photo is stored here: a staff-only school photo needs its own parent consent (later step).

create table k12_programme (
  org_id     uuid not null,
  id         uuid not null,
  preset     text not null check (preset in ('ib_pyp', 'ib_myp', 'ib_dp', 'gdpt_primary', 'gdpt_lower', 'gdpt_upper', 'cambridge', 'other')),
  name       text not null check (char_length(name) between 2 and 60),
  sort       int not null default 0,
  created_by text not null,
  created_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, name)
);

create table k12_grade (
  org_id       uuid not null,
  id           uuid not null,
  programme_id uuid not null,
  number       int not null check (number between 0 and 13),
  label        text not null check (char_length(label) between 1 and 40),
  primary key (org_id, id),
  unique (org_id, programme_id, number),
  foreign key (org_id, programme_id) references k12_programme (org_id, id)
);

create table k12_year (
  org_id       uuid not null,
  id           uuid not null,
  programme_id uuid not null,
  label        text not null check (char_length(label) between 4 and 40),
  starts_on    date not null,
  ends_on      date not null check (ends_on > starts_on),
  is_current   boolean not null default false,
  created_by   text not null,
  created_at   timestamptz not null,
  primary key (org_id, id),
  unique (org_id, programme_id, label),
  foreign key (org_id, programme_id) references k12_programme (org_id, id)
);
create unique index k12_year_one_current on k12_year (org_id, programme_id) where is_current;

create table k12_term (
  org_id    uuid not null,
  id        uuid not null,
  year_id   uuid not null,
  label     text not null check (char_length(label) between 1 and 40),
  starts_on date not null,
  ends_on   date not null check (ends_on > starts_on),
  primary key (org_id, id),
  unique (org_id, year_id, label),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);

create table k12_subject (
  org_id       uuid not null,
  id           uuid not null,
  programme_id uuid not null,
  name         text not null check (char_length(name) between 2 and 80),
  group_name   text not null default '' check (char_length(group_name) <= 40),
  grades       int[] not null default '{}',
  source       text not null default 'school' check (source in ('school', 'gdpt2018')),
  active       boolean not null default true,
  primary key (org_id, id),
  unique (org_id, programme_id, name),
  foreign key (org_id, programme_id) references k12_programme (org_id, id)
);

create table k12_student (
  org_id     uuid not null,
  learner_id text not null,
  status     text not null default 'active' check (status in ('active', 'graduated', 'left')),
  joined_on  date,
  updated_by text not null,
  updated_at timestamptz not null,
  primary key (org_id, learner_id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);

create table k12_enrolment (
  org_id       uuid not null,
  learner_id   text not null,
  year_id      uuid not null,
  grade_id     uuid not null,
  created_by   text not null,
  created_at   timestamptz not null,
  primary key (org_id, learner_id, year_id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id)
);
create index k12_enrolment_year on k12_enrolment (org_id, year_id);

create table k12_homeroom (
  org_id     uuid not null,
  id         uuid not null,
  year_id    uuid not null,
  grade_id   uuid not null,
  name       text not null check (char_length(name) between 1 and 40),
  teacher_id text,
  primary key (org_id, id),
  unique (org_id, year_id, name),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id),
  foreign key (org_id, teacher_id) references teacher (org_id, id)
);

-- one homeroom class per student and school year
create table k12_homeroom_member (
  org_id      uuid not null,
  year_id     uuid not null,
  learner_id  text not null,
  homeroom_id uuid not null,
  primary key (org_id, year_id, learner_id),
  foreign key (org_id, homeroom_id) references k12_homeroom (org_id, id),
  foreign key (org_id, learner_id, year_id) references k12_enrolment (org_id, learner_id, year_id)
);

create table k12_advisor (
  org_id     uuid not null,
  year_id    uuid not null,
  learner_id text not null,
  role       text not null check (role in ('homeroom', 'cas', 'pp', 'advisor')),
  teacher_id text not null,
  primary key (org_id, year_id, learner_id, role),
  foreign key (org_id, learner_id, year_id) references k12_enrolment (org_id, learner_id, year_id),
  foreign key (org_id, teacher_id) references teacher (org_id, id)
);

-- a subject class: an existing OGC class linked to a year, a subject and (optionally) a grade
create table k12_class (
  org_id     uuid not null,
  class_id   text not null,
  year_id    uuid not null,
  subject_id uuid not null,
  grade_id   uuid,
  primary key (org_id, class_id),
  foreign key (org_id, class_id) references class (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, subject_id) references k12_subject (org_id, id),
  foreign key (org_id, grade_id) references k12_grade (org_id, id)
);

-- more teachers on a subject class (the main teacher stays class.teacher_id)
create table k12_class_teacher (
  org_id     uuid not null,
  class_id   text not null,
  teacher_id text not null,
  role       text not null check (role in ('co_teacher', 'observer', 'student_teacher')),
  primary key (org_id, class_id, teacher_id),
  foreign key (org_id, class_id) references k12_class (org_id, class_id),
  foreign key (org_id, teacher_id) references teacher (org_id, id)
);

create table k12_promotion (
  org_id       uuid not null,
  id           uuid not null,
  from_year_id uuid not null,
  to_year_id   uuid not null,
  moved        int not null,
  kept         int not null,
  graduated    int not null,
  done_by      text not null,
  done_at      timestamptz not null,
  primary key (org_id, id),
  unique (org_id, from_year_id),
  foreign key (org_id, from_year_id) references k12_year (org_id, id),
  foreign key (org_id, to_year_id) references k12_year (org_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['k12_programme', 'k12_grade', 'k12_year', 'k12_term', 'k12_subject', 'k12_student',
                           'k12_enrolment', 'k12_homeroom', 'k12_homeroom_member', 'k12_advisor', 'k12_class',
                           'k12_class_teacher', 'k12_promotion']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;

grant update (name, sort) on k12_programme to ogc_app;
grant update (label) on k12_grade to ogc_app;
grant update (label, starts_on, ends_on, is_current) on k12_year to ogc_app;
grant delete on k12_term to ogc_app;
grant update (name, group_name, grades, active) on k12_subject to ogc_app;
grant update (status, joined_on, updated_by, updated_at) on k12_student to ogc_app;
grant update (grade_id) on k12_enrolment to ogc_app;
grant delete on k12_enrolment to ogc_app;
grant update (name, teacher_id) on k12_homeroom to ogc_app;
grant update (homeroom_id) on k12_homeroom_member to ogc_app;
grant delete on k12_homeroom_member to ogc_app;
grant update (teacher_id) on k12_advisor to ogc_app;
grant delete on k12_advisor to ogc_app;
grant update (year_id, subject_id, grade_id) on k12_class to ogc_app;
grant delete on k12_class to ogc_app;
grant delete on k12_class_teacher to ogc_app;

-- K12-1: a school reads its own package row (the learner cap follows the package: K-12 schools
-- 400 learners, Language School 15). The platform organization still writes it.
create policy org_package_own_school on org_package for select using (customer_org = ogc_current_org());
