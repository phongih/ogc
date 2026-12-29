-- HB-1 (owner 29/12): the GDPT 2018 gradebook of THCS / THPT subject classes (TT 22/2021, amended
-- by TT 89/2026). Per class, semester and learner: the regular assessments (ĐĐGtx), the mid-term
-- (ĐĐGgk) and end-of-term (ĐĐGck) ones — a score 0–10 with one decimal, or Đ / CĐ for a subject
-- assessed by comment — and the teacher's comment; draft → final, reopened on purpose (audited).
alter table k12_subject
  add column gdpt_assess text check (gdpt_assess in ('score', 'comment')),
  add column gdpt_tx int check (gdpt_tx between 2 and 4);
grant update (gdpt_assess, gdpt_tx) on k12_subject to ogc_app;

create table k12_gdpt_mark (
  org_id     uuid not null,
  id         uuid not null,
  class_id   text not null,
  term_id    uuid not null,
  learner_id text not null,
  tx         jsonb not null default '[]' check (jsonb_typeof(tx) = 'array' and jsonb_array_length(tx) <= 6),
  gk         text check (char_length(gk) <= 4),
  ck         text check (char_length(ck) <= 4),
  comment    text check (char_length(comment) <= 2000),
  state      text not null default 'draft' check (state in ('draft', 'final')),
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, id),
  unique (org_id, class_id, term_id, learner_id),
  foreign key (org_id, class_id) references class (org_id, id),
  foreign key (org_id, term_id) references k12_term (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
alter table k12_gdpt_mark enable row level security;
alter table k12_gdpt_mark force row level security;
create policy k12_gdpt_mark_tenant on k12_gdpt_mark
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on k12_gdpt_mark from public;
grant select, insert, update on k12_gdpt_mark to ogc_app;
