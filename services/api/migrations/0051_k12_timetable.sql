-- K12-2a (owner 24/12, OGC-ADR-088): the timetable of a K-12 school, by period.
--  - Bell schedule per programme: the periods of a day (label, start, end; a break is a period
--    nobody is placed in).
--  - Holidays per school year (a year belongs to a programme; the School page adds one holiday to
--    several years at once, as ManageBac keeps one calendar for the school).
--  - Timetables: one or more per year (e.g. one per semester, dates that do not overlap), a week
--    (Monday… on the chosen weekdays) or a rotation of N days that skips holidays, like many IB
--    schools. Slots place a subject class of the year in (day, period), with an optional room.
--  - Generation: every school day of the timetable becomes OGC sessions — one per slot — so period
--    attendance, Teaching Mode, excuses, make-ups and the family schedule work unchanged. Each
--    generated session is recorded in k12_session; regenerating removes the FUTURE generated
--    sessions nobody used (no mark, excuse, make-up) and creates them again. The application may
--    delete a session only through that path: the trigger below refuses any other delete.
create table k12_period (
  org_id       uuid not null,
  id           uuid not null,
  programme_id uuid not null,
  label        text not null check (char_length(label) between 1 and 30),
  starts_at    time not null,
  ends_at      time not null check (ends_at > starts_at),
  kind         text not null default 'lesson' check (kind in ('lesson', 'break')),
  primary key (org_id, id),
  unique (org_id, programme_id, label),
  foreign key (org_id, programme_id) references k12_programme (org_id, id)
);

create table k12_holiday (
  org_id    uuid not null,
  id        uuid not null,
  year_id   uuid not null,
  label     text not null check (char_length(label) between 1 and 60),
  starts_on date not null,
  ends_on   date not null check (ends_on >= starts_on),
  added_by  text not null,
  primary key (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create index k12_holiday_year on k12_holiday (org_id, year_id);

create table k12_timetable (
  org_id       uuid not null,
  id           uuid not null,
  year_id      uuid not null,
  label        text not null check (char_length(label) between 1 and 40),
  cycle        text not null default 'weekly' check (cycle in ('weekly', 'rotation')),
  -- weekly: the ISO weekdays taught (1 = Monday); rotation: the weekdays on which the cycle advances
  weekdays     int[] not null default '{1,2,3,4,5}',
  -- rotation only: the length of the cycle (Day 1 … Day N)
  cycle_days   int not null default 5 check (cycle_days between 2 and 20),
  starts_on    date not null,
  ends_on      date not null check (ends_on > starts_on),
  generated_at timestamptz,
  generated_by text,
  sessions     int not null default 0,
  created_by   text not null,
  created_at   timestamptz not null,
  primary key (org_id, id),
  unique (org_id, year_id, label),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  check (weekdays <@ '{1,2,3,4,5,6,7}'::int[] and cardinality(weekdays) between 1 and 7)
);

create table k12_slot (
  org_id       uuid not null,
  timetable_id uuid not null,
  day          int not null check (day between 1 and 20),
  period_id    uuid not null,
  class_id     text not null,
  room         text check (room is null or char_length(room) between 1 and 40),
  primary key (org_id, timetable_id, day, period_id, class_id),
  foreign key (org_id, timetable_id) references k12_timetable (org_id, id) on delete cascade,
  foreign key (org_id, period_id) references k12_period (org_id, id),
  foreign key (org_id, class_id) references k12_class (org_id, class_id)
);

alter table session add column duration_min int check (duration_min is null or duration_min between 5 and 600);
alter table session add column room_override text check (room_override is null or char_length(room_override) <= 40);

create table k12_session (
  org_id       uuid not null,
  session_id   text not null,
  timetable_id uuid not null,
  on_date      date not null,
  day          int not null,
  period_id    uuid not null,
  primary key (org_id, session_id),
  foreign key (org_id, session_id) references session (org_id, id) on delete cascade,
  foreign key (org_id, timetable_id) references k12_timetable (org_id, id),
  foreign key (org_id, period_id) references k12_period (org_id, id)
);
create index k12_session_tt on k12_session (org_id, timetable_id, on_date);

do $$
declare t text;
begin
  foreach t in array array['k12_period', 'k12_holiday', 'k12_timetable', 'k12_slot', 'k12_session'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())',
      t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;

-- The application (role ogc_app) deletes a session only when it was generated from a timetable (the
-- API picks the future ones nobody used; a mark, excuse or make-up still blocks the delete through
-- its key). The owner role (migrations, the synthetic seed's --reset) is not limited by this.
create function session_delete_guard() returns trigger language plpgsql as $$
begin
  if current_user = 'ogc_app'
     and not exists (select 1 from k12_session k where k.org_id = old.org_id and k.session_id = old.id) then
    raise exception 'only timetable sessions can be removed' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger session_delete_guard before delete on session
  for each row execute function session_delete_guard();
grant delete on session to ogc_app;
