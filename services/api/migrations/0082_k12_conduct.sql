-- K12-4b (owner 28/12): conduct. GDPT conduct ratings (TT 22/2021) per learner and term or year,
-- by the homeroom teacher; behaviour records (positive, concern, IB learner profile), shared with
-- the family only when the author chooses.
create table k12_conduct (
  org_id     uuid not null,
  id         uuid not null,
  learner_id text not null,
  year_id    uuid not null,
  term_id    uuid,
  rating     text not null check (rating in ('tot', 'kha', 'dat', 'chua_dat')),
  comment    text check (char_length(comment) <= 2000),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create unique index k12_conduct_one on k12_conduct
  (org_id, learner_id, year_id, coalesce(term_id, '00000000-0000-0000-0000-000000000000'::uuid));
create table k12_behaviour (
  org_id      uuid not null,
  id          uuid not null,
  learner_id  text not null,
  kind        text not null check (kind in ('positive', 'concern', 'profile')),
  category    text not null check (char_length(category) between 1 and 60),
  on_date     date not null,
  body        text not null check (char_length(body) between 1 and 2000),
  follow_up   text check (char_length(follow_up) <= 2000),
  state       text check (state in ('open', 'resolved')),
  shared      boolean not null default false,
  author_pid  text not null,
  author_name text not null,
  created_at  timestamptz not null,
  updated_at  timestamptz not null,
  hidden_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  check ((kind = 'concern') = (state is not null))
);
create index k12_behaviour_learner on k12_behaviour (org_id, learner_id, on_date desc);
do $$ declare t text; begin
  foreach t in array array['k12_conduct', 'k12_behaviour'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
