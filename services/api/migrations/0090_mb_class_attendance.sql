-- SP-2b (owner 29/12): class (per-period) attendance read from ManageBac, read only. A mirror:
-- for each class and day OGC has read, made equal to ManageBac (marks taken back are removed).
-- k12_mb_class_day records which class-days were read (and when), so the backfill since the start
-- of the year goes on night after night, newest first, and the last week is read again.
create table k12_mb_class_attendance (
  org_id     uuid not null,
  class_id   text not null,
  on_date    date not null,
  period     int not null check (period between -5 and 30),
  label      text not null check (char_length(label) between 1 and 30),
  learner_id text not null,
  mark       text not null check (mark in ('present', 'late', 'absent', 'excused')),
  note       text check (char_length(note) <= 200),
  primary key (org_id, class_id, on_date, period, learner_id),
  foreign key (org_id, class_id) references class (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create index k12_mb_class_attendance_learner on k12_mb_class_attendance (org_id, learner_id, on_date);
create table k12_mb_class_day (
  org_id   uuid not null,
  class_id text not null,
  on_date  date not null,
  read_at  timestamptz not null,
  marks    int not null default 0,
  primary key (org_id, class_id, on_date),
  foreign key (org_id, class_id) references class (org_id, id)
);
do $$ declare t text; begin
  foreach t in array array['k12_mb_class_attendance', 'k12_mb_class_day'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
