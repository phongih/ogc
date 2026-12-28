-- RC-2 (owner 28/12): approval and release of report cards.
--  - k12_report_approval: the programme's coordinator approves a learner's card as it stands
--    (its content hash); if the card changes afterwards the approval no longer holds.
--  - k12_report_release: each release is a version of the card frozen as it was released. Rows
--    are never changed or deleted (only select and insert are granted, and a trigger refuses the
--    rest); to correct a card the school reissues it as the next version, with a reason.
create table k12_report_approval (
  org_id      uuid not null,
  period_id   uuid not null,
  learner_id  text not null,
  hash        text not null check (char_length(hash) = 64),
  approved_by text not null,
  approved_at timestamptz not null,
  primary key (org_id, period_id, learner_id),
  foreign key (org_id, period_id) references k12_report_period (org_id, id)
);
create table k12_report_release (
  org_id      uuid not null,
  id          uuid not null,
  period_id   uuid not null,
  learner_id  text not null,
  version     int not null check (version >= 1),
  card        jsonb not null,
  hash        text not null check (char_length(hash) = 64),
  reason      text check (reason is null or char_length(reason) between 3 and 500),
  approved_by text not null,
  approved_at timestamptz not null,
  released_by text not null,
  released_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, period_id, learner_id, version),
  check (version = 1 or reason is not null),
  foreign key (org_id, period_id) references k12_report_period (org_id, id)
);
create index k12_report_release_learner on k12_report_release (org_id, learner_id);
create function k12_report_release_frozen() returns trigger language plpgsql as $$
begin
  raise exception 'a released report card is not changed: reissue it as a new version';
end $$;
create trigger k12_report_release_frozen before update or delete on k12_report_release
  for each row execute function k12_report_release_frozen();
do $$ declare t text; begin
  foreach t in array array['k12_report_approval', 'k12_report_release'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update, delete on k12_report_approval to ogc_app;
