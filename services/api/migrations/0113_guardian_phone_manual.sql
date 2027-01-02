-- Owner 02/01/2027: staff type a parent's mobile number when adding the parent, or on the parent's
-- card. It sits with the numbers read from ManageBac (shown masked, revealed with an audit), marked
-- as typed by the school; the nightly ManageBac sync never overwrites a typed number.
alter table k12_guardian_phone drop constraint k12_guardian_phone_source_check;
alter table k12_guardian_phone add constraint k12_guardian_phone_source_check
  check (source in ('managebac', 'manual'));
alter table k12_guardian_phone add column updated_by text;
