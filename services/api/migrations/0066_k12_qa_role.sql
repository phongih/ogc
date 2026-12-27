-- QA-0 (owner 27/12): the school's QA (quality assurance) role. The school's administrator appoints
-- it, like the academic manager; it reads every programme's compliance (attendance taken, units
-- planned, gradebooks kept) to follow up — it changes nothing. No programme, no MOET flag.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'k12_position'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%academic_manager%'
  loop
    execute format('alter table k12_position drop constraint %I', c.conname);
  end loop;
end $$;
alter table k12_position
  add constraint k12_position_kind check (kind in ('academic_manager', 'coordinator', 'qa')),
  add constraint k12_position_shape check (
    (kind in ('academic_manager', 'qa') and programme_id is null and not moet)
    or (kind = 'coordinator' and ((programme_id is null) <> (not moet)))
  );
