-- W-1 (owner 21/12): "Words I know" — the words of vocabulary cards in lessons a learner completed,
-- reviewed with spaced repetition (Leitner boxes 1–5: again in 1, 2, 4, 8, 16 days). A day with
-- enough reviews earns XP through the closed catalog (words_reviewed); the reviews are evidence.
create table word_review (
  org_id     uuid not null,
  learner_id text not null,
  word_key   text not null check (length(word_key) between 1 and 80),
  box        integer not null check (box between 1 and 5),
  due_on     date not null,
  reviews    integer not null default 0,
  remembered integer not null default 0,
  last_at    timestamptz not null,
  primary key (org_id, learner_id, word_key),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create table word_review_event (
  org_id     uuid not null,
  learner_id text not null,
  word_key   text not null check (length(word_key) between 1 and 80),
  remembered boolean not null,
  at         timestamptz not null,
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create index word_review_event_learner on word_review_event (org_id, learner_id, at);

do $$
declare t text;
begin
  foreach t in array array['word_review', 'word_review_event'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update (box, due_on, reviews, remembered, last_at) on word_review to ogc_app;

alter table reward_rule drop constraint reward_rule_kind_check;
alter table reward_rule add constraint reward_rule_kind_check
  check (kind in ('activity_completed', 'practice_scored', 'speaking_approved', 'makeup_done', 'mission_approved', 'words_reviewed'));
