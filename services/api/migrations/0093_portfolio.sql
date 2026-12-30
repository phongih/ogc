-- SP-5a (owner 30/12): student portfolios, after ManageBac's (help centre article, no code):
-- a timeline of notes, reflections, links, photos, files and videos; each item with ManageBac's
-- three privacy levels; files kept on the school's Google Shared Drive (as EduOS's IDC and
-- submission archive), never in this database. Drive names carry ids only, never a name.
create table k12_portfolio_item (
  org_id      uuid not null,
  id          uuid not null,
  learner_id  text not null,
  kind        text not null check (kind in ('note', 'reflection', 'link', 'file', 'photo', 'video')),
  title       text not null check (char_length(title) between 1 and 200),
  body        text check (char_length(body) <= 8000),
  url         text check (url ~ '^https://' and char_length(url) <= 1000),
  on_date     date not null,
  -- all = the student, parents and teachers; family = parents and teachers; school = teachers
  privacy     text not null check (privacy in ('all', 'family', 'school')),
  class_id    text,
  starred     boolean not null default false,
  author_pid  text not null,
  author_name text not null,
  author_role text not null check (author_role in ('staff', 'teacher', 'learner')),
  created_at  timestamptz not null,
  updated_at  timestamptz not null,
  hidden_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade
);
create index k12_portfolio_item_learner on k12_portfolio_item (org_id, learner_id, on_date desc);
create table k12_portfolio_file (
  org_id      uuid not null,
  id          uuid not null,
  item_id     uuid not null,
  name        text not null check (char_length(name) between 1 and 200),
  mime        text not null check (char_length(mime) between 3 and 120),
  size        bigint not null check (size between 1 and 314572800),
  state       text not null check (state in ('uploading', 'ready')),
  received    bigint not null default 0,
  -- the Drive upload session (a bearer capability: never leaves the server) and the file
  session     text check (char_length(session) <= 2000),
  drive_id    text check (drive_id ~ '^[A-Za-z0-9_-]{10,100}$'),
  created_at  timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, item_id) references k12_portfolio_item (org_id, id) on delete cascade,
  check ((state = 'ready') = (drive_id is not null))
);
create index k12_portfolio_file_item on k12_portfolio_file (org_id, item_id);
-- per programme, as ManageBac's Portfolio › Access & Permissions
create table k12_portfolio_setting (
  org_id          uuid not null,
  programme_id    uuid not null,
  student_access  text not null check (student_access in ('full', 'read', 'none')),
  parent_access   text not null check (parent_access in ('read', 'none')),
  default_privacy text not null check (default_privacy in ('all', 'family', 'school')),
  updated_by      text not null,
  updated_at      timestamptz not null,
  primary key (org_id, programme_id),
  foreign key (org_id, programme_id) references k12_programme (org_id, id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['k12_portfolio_item', 'k12_portfolio_file', 'k12_portfolio_setting'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
