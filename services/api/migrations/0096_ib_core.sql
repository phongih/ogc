-- IB-2 (owner 30/12): the IB core's progress, after ManageBac's "Reviewing Community Engagement
-- (MYP) progress" (help centre): MYP Community Engagement (Service as Action) and DP CAS share one
-- model — experiences (planned hours, targeted learning outcomes, CAS strands) the student
-- proposes and the advisor approves; reflections, evidence, meetings and notes; the learning
-- outcomes reached, a progress indicator (Excellent / On-track / Concern / to be determined),
-- "completed the programme"; a term evaluation. The student writes, the advisor and the
-- coordinator review, the family reads (never the staff's private notes).
create table k12_core_experience (
  org_id        uuid not null,
  id            uuid not null,
  kind          text not null check (kind in ('ce', 'cas')),
  year_id       uuid not null,
  learner_id    text not null,
  title         text not null check (char_length(title) between 1 and 200),
  description   text check (char_length(description) <= 4000),
  planned_hours numeric(5, 1) check (planned_hours between 0 and 999),
  hours         numeric(5, 1) check (hours between 0 and 999),
  starts_on     date,
  ends_on       date,
  outcomes      text[] not null default '{}',
  strands       text[] not null default '{}',
  state         text not null check (state in ('proposed', 'approved', 'needs_revision', 'complete')),
  review_note   text check (char_length(review_note) <= 2000),
  reviewed_by   text,
  reviewed_name text,
  reviewed_at   timestamptz,
  author_pid    text not null,
  author_role   text not null check (author_role in ('learner', 'teacher', 'staff')),
  created_at    timestamptz not null,
  updated_at    timestamptz not null,
  hidden_at     timestamptz,
  primary key (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade,
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create index k12_core_experience_learner on k12_core_experience (org_id, kind, year_id, learner_id);
create table k12_core_entry (
  org_id        uuid not null,
  id            uuid not null,
  experience_id uuid not null,
  kind          text not null check (kind in ('reflection', 'evidence', 'meeting', 'comment', 'note')),
  body          text not null check (char_length(body) between 1 and 8000),
  url           text check (url ~ '^https://' and char_length(url) <= 1000),
  author_pid    text not null,
  author_name   text not null,
  author_role   text not null check (author_role in ('learner', 'teacher', 'staff')),
  created_at    timestamptz not null,
  hidden_at     timestamptz,
  primary key (org_id, id),
  foreign key (org_id, experience_id) references k12_core_experience (org_id, id) on delete cascade
);
create index k12_core_entry_experience on k12_core_entry (org_id, experience_id, created_at);
create table k12_core_progress (
  org_id      uuid not null,
  kind        text not null check (kind in ('ce', 'cas')),
  year_id     uuid not null,
  learner_id  text not null,
  outcomes    text[] not null default '{}',
  indicator   text check (indicator in ('excellent', 'on_track', 'concern')),
  completed   boolean not null default false,
  updated_by  text not null,
  updated_at  timestamptz not null,
  primary key (org_id, kind, year_id, learner_id),
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade
);
create table k12_core_term_eval (
  org_id      uuid not null,
  kind        text not null check (kind in ('ce', 'cas')),
  term_id     uuid not null,
  learner_id  text not null,
  descriptor  text check (descriptor in ('excellent', 'on_track', 'concern')),
  comment     text check (char_length(comment) <= 2000),
  updated_by  text not null,
  updated_name text not null,
  updated_at  timestamptz not null,
  primary key (org_id, kind, term_id, learner_id),
  foreign key (org_id, term_id) references k12_term (org_id, id) on delete cascade,
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['k12_core_experience', 'k12_core_entry', 'k12_core_progress', 'k12_core_term_eval'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
