-- K12-MB-sync (owner 25/12): a school turns on the nightly ManageBac sync; the last run is kept.
alter table k12_mb_connection add column sync_nightly boolean not null default false;
alter table k12_mb_connection add column last_sync jsonb;
grant update (sync_nightly, last_sync) on k12_mb_connection to ogc_app;
-- a student ManageBac no longer has: when the sync let them go
alter table k12_student add column left_on date;
grant update (left_on) on k12_student to ogc_app;
