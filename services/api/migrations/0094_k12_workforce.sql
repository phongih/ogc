-- WF-1 (owner 30/12): teacher load of a K-12 school in timetable periods a week, after EduOS's
-- Workforce › Teacher Load (code only): a contract standard (32 periods a week by default, a
-- minimum of 25, under 20 is a shortage), each teacher's FTE (a part-time teacher at 0.5 has a
-- standard of 16). The load itself is read from the timetable, never stored.
create table k12_workforce_setting (
  org_id      uuid primary key,
  standard    int not null check (standard between 5 and 60),
  minimum     int not null,
  shortage    int not null,
  weeks       int check (weeks between 20 and 52),
  updated_by  text not null,
  updated_at  timestamptz not null,
  check (shortage < minimum and minimum <= standard and shortage >= 0)
);
create table k12_teacher_contract (
  org_id      uuid not null,
  teacher_id  text not null,
  fte         numeric(3, 2) not null check (fte > 0 and fte <= 1),
  note        text check (char_length(note) <= 200),
  updated_by  text not null,
  updated_at  timestamptz not null,
  primary key (org_id, teacher_id),
  foreign key (org_id, teacher_id) references teacher (org_id, id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['k12_workforce_setting', 'k12_teacher_contract'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
