-- TM-3 (owner 23/12, OGC-ADR-081): more screens follow a live lesson — a TV at the back, a screen
-- in another room, a parent watching from home. A screen opens /display, shows a 6-digit code;
-- the teacher enters it on the remote and gives the screen a role. The screen then holds a key
-- (only its SHA-256 is stored) that shows that one live lesson until it ends or is removed.
create table live_display (
  org_id      uuid not null,
  id          uuid not null,
  live_id     uuid not null,
  key_hash    text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  role        text not null check (role in ('slides', 'board', 'answers')),
  label       text not null default '' check (char_length(label) <= 40),
  created_by  text not null,
  created_at  timestamptz not null,
  revoked_at  timestamptz,
  primary key (org_id, id),
  unique (key_hash),
  foreign key (org_id, live_id) references live_class (org_id, id)
);
alter table live_display enable row level security;
alter table live_display force row level security;
create policy live_display_tenant on live_display using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on live_display from public;
grant select, insert on live_display to ogc_app;
grant update (revoked_at, role) on live_display to ogc_app;
