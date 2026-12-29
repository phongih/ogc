-- SP-2a (owner 29/12): homeroom attendance read from ManageBac from the start of the school year
-- (read only; SNA takes attendance in ManageBac). A mark knows where it came from: ManageBac's
-- are mirrored (made equal to ManageBac, removed when ManageBac no longer has them); a mark
-- entered in OGC is never overwritten by ManageBac.
alter table k12_homeroom_attendance
  add column source text not null default 'ogc' check (source in ('ogc', 'managebac'));
grant delete on k12_homeroom_attendance to ogc_app;
