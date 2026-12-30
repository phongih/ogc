-- WF-2a (owner 30/12): other duties in periods a week, and the school's exceptions, after
-- EduOS's Workforce (code only). A teacher's load has two parts:
--   A: teaching periods from the timetable, plus an exception the school approves (periods added,
--      or a duty of B moved into A) — the load band (over / meet / under / shortage) is read on A;
--   B: other duties at the school's rates (homeroom, advisors, academic roles, co-teaching — read
--      from OGC — and duties entered by hand) — shown beside A, never in the band.
-- Rates per duty: periods a week for each one held, or for each student (advisors), or for each
-- co-taught period. EduOS's figures are the defaults; the school changes them.
create table k12_duty_rate (
  org_id     uuid not null,
  code       text not null check (code ~ '^[a-z_]{2,30}$'),
  label      text not null check (char_length(label) between 1 and 80),
  unit       text not null check (unit in ('each', 'student', 'period')),
  periods    numeric(4, 2) not null check (periods between 0 and 20),
  active     boolean not null default true,
  updated_by text not null,
  updated_at timestamptz not null,
  primary key (org_id, code)
);
-- a duty entered by hand for a teacher (learning support, examiner, CCA, duty roster…)
create table k12_duty_item (
  org_id     uuid not null,
  id         uuid not null,
  teacher_id text not null,
  code       text not null check (code ~ '^[a-z_]{2,30}$'),
  label      text check (char_length(label) <= 80),
  quantity   numeric(5, 2) not null check (quantity > 0 and quantity <= 200),
  note       text check (char_length(note) <= 200),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, teacher_id) references teacher (org_id, id) on delete cascade
);
create index k12_duty_item_teacher on k12_duty_item (org_id, teacher_id);
-- the school's exception: periods counted in A (one per teacher; source = the B duty moved in)
create table k12_load_exception (
  org_id     uuid not null,
  teacher_id text not null,
  periods    numeric(4, 1) not null check (periods > 0 and periods <= 40),
  source     text check (char_length(source) <= 80),
  note       text check (char_length(note) <= 300),
  set_by     text not null,
  set_name   text not null check (char_length(set_name) <= 120),
  set_at     timestamptz not null,
  primary key (org_id, teacher_id),
  foreign key (org_id, teacher_id) references teacher (org_id, id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['k12_duty_rate', 'k12_duty_item', 'k12_load_exception'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
