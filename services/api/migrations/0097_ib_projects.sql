-- IB-3 (owner 30/12): the IB projects by milestones — DP Extended Essay and TOK, MYP Personal and
-- Community Projects, the PYP Exhibition. A student's project (title, question, subject, group),
-- milestones done, the programme's deadlines per milestone, entries (reflections, meetings,
-- comments, private notes, evidence from the portfolio), grades as the programme gives them.
create table k12_project (
  org_id      uuid not null,
  id          uuid not null,
  kind        text not null check (kind in ('ee', 'tok', 'pp', 'cp', 'exhibition')),
  year_id     uuid not null,
  learner_id  text not null,
  title       text check (char_length(title) <= 300),
  question    text check (char_length(question) <= 1000),
  subject     text check (char_length(subject) <= 120),
  group_name  text check (char_length(group_name) <= 120),
  status      text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'complete')),
  grades      jsonb not null default '{}',
  updated_by  text not null,
  updated_at  timestamptz not null,
  primary key (org_id, id),
  unique (org_id, kind, year_id, learner_id),
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade,
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create table k12_project_step (
  org_id     uuid not null,
  project_id uuid not null,
  code       text not null check (code ~ '^[a-z_]{2,30}$'),
  done_at    timestamptz not null,
  done_by    text not null,
  done_name  text not null,
  primary key (org_id, project_id, code),
  foreign key (org_id, project_id) references k12_project (org_id, id) on delete cascade
);
create table k12_project_deadline (
  org_id   uuid not null,
  year_id  uuid not null,
  kind     text not null check (kind in ('ee', 'tok', 'pp', 'cp', 'exhibition')),
  code     text not null check (code ~ '^[a-z_]{2,30}$'),
  due_on   date not null,
  set_by   text not null,
  set_at   timestamptz not null,
  primary key (org_id, year_id, kind, code),
  foreign key (org_id, year_id) references k12_year (org_id, id) on delete cascade
);
create table k12_project_entry (
  org_id      uuid not null,
  id          uuid not null,
  project_id  uuid not null,
  kind        text not null check (kind in ('reflection', 'evidence', 'meeting', 'comment', 'note')),
  body        text not null check (char_length(body) between 1 and 8000),
  url         text check (url ~ '^https://' and char_length(url) <= 1000),
  portfolio_item_id uuid,
  author_pid  text not null,
  author_name text not null,
  author_role text not null check (author_role in ('learner', 'teacher', 'staff')),
  created_at  timestamptz not null,
  hidden_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, project_id) references k12_project (org_id, id) on delete cascade
);
create index k12_project_entry_project on k12_project_entry (org_id, project_id, created_at);
do $$ declare t text; begin
  foreach t in array array['k12_project', 'k12_project_step', 'k12_project_deadline', 'k12_project_entry'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
