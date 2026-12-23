-- TM-1 (owner 23/12, OGC-ADR-077): Teaching Mode. A teacher runs a lesson live in class: the
-- projector shows the slide, the teacher's phone is the remote. One open live lesson per class.
create table live_class (
  org_id         uuid not null,
  id             uuid not null,
  class_id       text not null,
  session_id     text,
  teacher_principal text not null,
  course_ref     text,
  course_version integer,
  state          jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  version        integer not null default 1,
  started_at     timestamptz not null,
  ended_at       timestamptz,
  notes          text check (notes is null or char_length(notes) <= 2000),
  reached        jsonb,
  primary key (org_id, id),
  foreign key (org_id, class_id) references class (org_id, id),
  check (octet_length(state::text) <= 16384)
);
create unique index live_class_open on live_class (org_id, class_id) where ended_at is null;

-- Stars given in class: evidence for the "Class star" reward (XP, closed catalog).
create table live_star (
  org_id     uuid not null,
  id         uuid not null,
  live_id    uuid not null,
  learner_id text not null,
  points     integer not null check (points between 1 and 5),
  given_by   text not null,
  at         timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, live_id) references live_class (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['live_class', 'live_star'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update (state, version, ended_at, notes, reached, session_id) on live_class to ogc_app;

alter table reward_rule drop constraint reward_rule_kind_check;
alter table reward_rule add constraint reward_rule_kind_check
  check (kind in ('activity_completed', 'practice_scored', 'speaking_approved', 'makeup_done', 'mission_approved', 'words_reviewed', 'class_star'));
