-- HB-2 (owner 29/12): the học bạ of a GDPT THCS / THPT learner for a school year (TT 22/2021, as
-- amended by TT 89/2026). OGC assembles it from the GDPT gradebook (HB-1), the conduct ratings
-- (K12-4b) and homeroom attendance; the homeroom teacher writes the year's comment; the
-- principal's step (the school's administrator or the academic manager) releases it to the
-- family as a version that is never changed (a change is released again, with a reason).
create table k12_hoc_ba (
  org_id     uuid not null,
  learner_id text not null,
  year_id    uuid not null,
  comment    text check (char_length(comment) <= 2000),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, learner_id, year_id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create table k12_hoc_ba_release (
  org_id      uuid not null,
  id          uuid not null,
  year_id     uuid not null,
  learner_id  text not null,
  version     int not null check (version >= 1),
  card        jsonb not null,
  hash        text not null check (char_length(hash) = 64),
  reason      text check (reason is null or char_length(reason) between 3 and 500),
  released_by text not null,
  released_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, year_id, learner_id, version),
  check (version = 1 or reason is not null),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create index k12_hoc_ba_release_learner on k12_hoc_ba_release (org_id, learner_id);
create function k12_hoc_ba_release_frozen() returns trigger language plpgsql as $$
begin
  raise exception 'a released học bạ is not changed: release it again as a new version';
end $$;
create trigger k12_hoc_ba_release_frozen before update or delete on k12_hoc_ba_release
  for each row execute function k12_hoc_ba_release_frozen();
do $$ declare t text; begin
  foreach t in array array['k12_hoc_ba', 'k12_hoc_ba_release'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update on k12_hoc_ba to ogc_app;
