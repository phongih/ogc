-- EX-1 (owner 23/12, OGC-ADR-075): a parent or a learner asks, before a session starts, to be
-- excused from it; staff of the center or the class teacher accept or decline. An accepted
-- absence goes to the make-up queue at once and is shown as "excused" — it does not lower the
-- attendance rate and does not count in absences in a row.
create table absence_excuse (
  org_id         uuid not null,
  id             text not null,
  session_id     text not null,
  learner_id     text not null,
  reason         text not null check (char_length(reason) between 1 and 300),
  submitted_by   text not null,
  submitted_role text not null check (submitted_role in ('guardian', 'learner')),
  submitted_at   timestamptz not null,
  state          text not null default 'pending'
                 check (state in ('pending', 'accepted', 'declined', 'withdrawn')),
  decided_by     text,
  decided_at     timestamptz,
  decided_note   text check (decided_note is null or char_length(decided_note) <= 300),
  primary key (org_id, id),
  foreign key (org_id, session_id) references session (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
-- one live request per learner and session
create unique index absence_excuse_live on absence_excuse (org_id, session_id, learner_id)
  where state in ('pending', 'accepted');
alter table absence_excuse enable row level security;
alter table absence_excuse force row level security;
create policy absence_excuse_tenant on absence_excuse
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on absence_excuse from public;
grant select, insert on absence_excuse to ogc_app;
grant update (state, decided_by, decided_at, decided_note) on absence_excuse to ogc_app;
