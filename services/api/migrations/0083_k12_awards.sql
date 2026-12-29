-- K12-4c (owner 29/12): awards — titles at the end of a term or year (school-defined, with a rule
-- OGC suggests by; nominated, approved by the programme's coordinator, not by the nominator),
-- achievements (shared with the family on choice), houses and house points.
create table k12_award_type (
  org_id       uuid not null,
  id           uuid not null,
  programme_id uuid,
  name         text not null check (char_length(name) between 1 and 120),
  scope        text not null check (scope in ('term', 'year')),
  min_average  numeric check (min_average between 0 and 100),
  min_each     numeric check (min_each between 0 and 100),
  min_conduct  text check (min_conduct in ('tot', 'kha', 'dat', 'chua_dat')),
  description  text not null default '' check (char_length(description) <= 1000),
  active       boolean not null default true,
  updated_by   text not null,
  updated_at   timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, programme_id) references k12_programme (org_id, id)
);
create table k12_award (
  org_id       uuid not null,
  id           uuid not null,
  type_id      uuid not null,
  learner_id   text not null,
  year_id      uuid not null,
  term_id      uuid,
  state        text not null default 'nominated' check (state in ('nominated', 'approved', 'rejected')),
  note         text check (char_length(note) <= 1000),
  nominated_by text not null,
  nominated_at timestamptz not null,
  decided_by   text,
  decided_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, type_id) references k12_award_type (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create unique index k12_award_one on k12_award
  (org_id, type_id, learner_id, year_id, coalesce(term_id, '00000000-0000-0000-0000-000000000000'::uuid));
create table k12_achievement (
  org_id      uuid not null,
  id          uuid not null,
  learner_id  text not null,
  title       text not null check (char_length(title) between 1 and 200),
  level       text not null check (level in ('school', 'city', 'national', 'international')),
  on_date     date not null,
  issuer      text check (char_length(issuer) <= 200),
  body        text check (char_length(body) <= 2000),
  shared      boolean not null default true,
  author_pid  text not null,
  author_name text not null,
  created_at  timestamptz not null,
  hidden_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create table k12_house (
  org_id     uuid not null,
  id         uuid not null,
  name       text not null check (char_length(name) between 1 and 60),
  color      text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  active     boolean not null default true,
  primary key (org_id, id),
  unique (org_id, name)
);
create table k12_house_member (
  org_id     uuid not null,
  learner_id text not null,
  house_id   uuid not null,
  primary key (org_id, learner_id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, house_id) references k12_house (org_id, id)
);
create table k12_house_point (
  org_id     uuid not null,
  id         uuid not null,
  learner_id text not null,
  house_id   uuid not null,
  points     int not null check (points between 1 and 20),
  reason     text not null check (char_length(reason) between 1 and 200),
  author_pid text not null,
  author_name text not null,
  created_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, house_id) references k12_house (org_id, id)
);
create index k12_house_point_house on k12_house_point (org_id, house_id, created_at);
do $$ declare t text; begin
  foreach t in array array['k12_award_type', 'k12_award', 'k12_achievement', 'k12_house', 'k12_house_member', 'k12_house_point'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
