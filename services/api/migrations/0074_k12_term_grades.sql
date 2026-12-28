-- K12-3c (owner 28/12): term grades. The teacher sets them, OGC suggests (owner's choice): per
-- learner, per class, per term of the year — MYP a level per criterion (0–8) and, with all four,
-- the 1–7 grade from the programme's boundaries; PYP a level per strand; DP a 1–7 grade.
-- draft → final (the teacher's call); a final grade can be reopened (audited).
create table k12_term_grade (
  org_id     uuid not null,
  id         uuid not null,
  class_id   text not null,
  term_id    uuid not null,
  learner_id text not null,
  levels     jsonb not null default '[]',
  grade      text check (char_length(grade) <= 12),
  comment    text check (char_length(comment) <= 8000),
  state      text not null default 'draft' check (state in ('draft', 'final')),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, id),
  unique (org_id, class_id, term_id, learner_id),
  foreign key (org_id, term_id) references k12_term (org_id, id)
);
-- the grade boundaries of a programme in a year (MYP: the four criteria's total → 1–7)
create table k12_boundaries (
  org_id       uuid not null,
  programme_id uuid not null,
  year_id      uuid not null,
  bands        jsonb not null,
  set_by       text not null,
  set_at       timestamptz not null,
  primary key (org_id, programme_id, year_id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
do $$ declare t text; begin
  foreach t in array array['k12_term_grade', 'k12_boundaries'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update on %I to ogc_app', t);
  end loop;
end $$;
