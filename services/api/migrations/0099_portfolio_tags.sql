-- PF-2 (owner 30/12): tagging and assessing at the post, and the links out (design:
-- OGC_Portfolio_thiet_ke.md). A tag ties one student on a post to a target of OGC's catalogues —
-- a subject's criterion (with a level on its scale), an ATL skill cluster (Novice … Expert), a
-- learner profile attribute, a standard, a CAS / CE learning outcome, a unit — so evidence and
-- the level sit together. Teachers pick up to three posts per student, class and term for the
-- report card; a post can be the evidence of a CAS / CE experience without being entered again.
create table k12_portfolio_tag (
  org_id      uuid not null,
  id          uuid not null,
  post_id     uuid not null,
  learner_id  text not null,
  target      text not null
    check (target in ('criterion', 'atl', 'learner_profile', 'standard', 'core_outcome', 'unit')),
  -- a criterion / standard / unit id, an ATL cluster code, a profile attribute, an outcome code
  target_id   text not null check (char_length(target_id) between 1 and 64),
  -- the target's name when tagged (the catalogue may change after)
  label       text not null check (char_length(label) between 1 and 200),
  -- a criterion's level on its scale (a number), an ATL level; none for the rest
  level       text check (char_length(level) <= 20),
  set_role    text not null check (set_role in ('staff', 'teacher', 'learner')),
  set_by      text not null,
  set_name    text not null check (char_length(set_name) <= 120),
  set_at      timestamptz not null,
  primary key (org_id, id),
  unique (org_id, post_id, learner_id, target, target_id),
  foreign key (org_id, post_id, learner_id)
    references k12_portfolio_post_learner (org_id, post_id, learner_id) on delete cascade
);
create index k12_portfolio_tag_learner on k12_portfolio_tag (org_id, learner_id, target, target_id);

-- the posts a class's report card shows for a student in a term (at most three, in order)
create table k12_term_evidence (
  org_id     uuid not null,
  class_id   text not null,
  term_id    uuid not null,
  learner_id text not null,
  post_id    uuid not null,
  sort       int not null default 0,
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, class_id, term_id, learner_id, post_id),
  foreign key (org_id, term_id) references k12_term (org_id, id) on delete cascade,
  foreign key (org_id, post_id) references k12_portfolio_post (org_id, id) on delete cascade
);

-- a CAS / CE entry that is a portfolio post
alter table k12_core_entry add column portfolio_post_id uuid;

do $$ declare t text; begin
  foreach t in array array['k12_portfolio_tag', 'k12_term_evidence'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
