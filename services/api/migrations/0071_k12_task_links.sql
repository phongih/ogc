-- CP-3 (owner 27/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §2.4): a task belongs to a unit and
-- assesses criteria. ManageBac tasks keep coming from the sync (their unit and criteria, set in
-- OGC, are kept: the sync only refreshes ManageBac's fields); teachers may also add OGC tasks.
-- The unit is not a foreign key: a unit deleted from a plan leaves the task unlinked.
alter table k12_task
  add column unit_id    uuid,
  add column criteria   uuid[] not null default '{}',
  add column linked_by  text,
  add column linked_at  timestamptz,
  add column created_by text;
alter table k12_task alter column ext_id drop not null;
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'k12_task'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%source%'
  loop
    execute format('alter table k12_task drop constraint %I', c.conname);
  end loop;
end $$;
alter table k12_task
  add constraint k12_task_source check (source in ('managebac', 'ogc')),
  add constraint k12_task_ext_shape check ((source = 'managebac') = (ext_id is not null));
create index k12_task_unit on k12_task (org_id, unit_id) where unit_id is not null;
