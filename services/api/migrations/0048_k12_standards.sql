-- K12-1b (owner 23/12, OGC-ADR-085): more programmes, enrichment programmes, and the standards
-- catalogue with reviewed links between standards — the base of the curriculum matrices.
--  - presets: US / California (K-12), Cambridge by stage (Primary, Lower Secondary, IGCSE,
--    AS & A Level), and the Vietnamese integrated programme (Toán, Khoa học, Tiếng Anh);
--  - a programme is `core` (the school's main programme) or `enrichment` (students opt in, some
--    subjects, extra periods); an enrichment subject may point to the core subject it extends;
--  - k12_standard: one standard / requirement of a subject (MOET "yêu cầu cần đạt", a Common Core
--    code, a Cambridge syllabus point, an IB criterion, or the school's own) — codes and short
--    descriptions; MOET lower-secondary requirements can be loaded from the programme document;
--  - k12_standard_link: two standards that cover the same ground (equivalent / partial / broader /
--    narrower). One person proposes, ANOTHER approves or rejects (maker-checker), both recorded.

alter table k12_programme drop constraint k12_programme_preset_check;
alter table k12_programme add constraint k12_programme_preset_check check (preset in (
  'ib_pyp', 'ib_myp', 'ib_dp', 'gdpt_primary', 'gdpt_lower', 'gdpt_upper', 'cambridge', 'other',
  'us_ca', 'cambridge_primary', 'cambridge_lower', 'cambridge_igcse', 'cambridge_alevel', 'integrated'));
alter table k12_programme add column kind text not null default 'core' check (kind in ('core', 'enrichment'));
grant update (kind) on k12_programme to ogc_app;

alter table k12_subject add column core_subject_id uuid;
alter table k12_subject add foreign key (org_id, core_subject_id) references k12_subject (org_id, id);
grant update (core_subject_id) on k12_subject to ogc_app;

create table k12_standard (
  org_id      uuid not null,
  id          uuid not null,
  subject_id  uuid not null,
  grade       int check (grade between 0 and 13),
  code        text not null check (char_length(code) between 1 and 60),
  description text not null check (char_length(description) between 2 and 600),
  topic       text not null default '' check (char_length(topic) <= 160),
  framework   text not null check (framework in ('moet2018', 'us_ca', 'cambridge', 'ib', 'school')),
  source      text not null default 'school' check (source in ('school', 'moet2018')),
  active      boolean not null default true,
  sort        int not null default 0,
  created_by  text not null,
  created_at  timestamptz not null,
  primary key (org_id, id),
  unique (org_id, subject_id, code),
  foreign key (org_id, subject_id) references k12_subject (org_id, id)
);
create index k12_standard_subject on k12_standard (org_id, subject_id, grade);

create table k12_standard_link (
  org_id      uuid not null,
  id          uuid not null,
  from_id     uuid not null,
  to_id       uuid not null check (to_id <> from_id),
  relation    text not null check (relation in ('equivalent', 'partial', 'broader', 'narrower')),
  note        text not null default '' check (char_length(note) <= 300),
  state       text not null default 'proposed' check (state in ('proposed', 'approved', 'rejected')),
  proposed_by text not null,
  proposed_at timestamptz not null,
  decided_by  text,
  decided_at  timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 300),
  primary key (org_id, id),
  unique (org_id, from_id, to_id),
  foreign key (org_id, from_id) references k12_standard (org_id, id),
  foreign key (org_id, to_id) references k12_standard (org_id, id),
  check (state = 'proposed' or (decided_by is not null and decided_by <> proposed_by))
);
create index k12_standard_link_to on k12_standard_link (org_id, to_id);

do $$
declare t text;
begin
  foreach t in array array['k12_standard', 'k12_standard_link']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update (description, topic, grade, active) on k12_standard to ogc_app;
grant update (state, decided_by, decided_at, decision_note) on k12_standard_link to ogc_app;
