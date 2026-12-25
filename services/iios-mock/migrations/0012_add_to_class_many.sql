-- K12-MB-3b (owner 25/12): one class, many learners (ManageBac class memberships).
alter table iios_directory_request drop constraint iios_directory_request_kind_check;
alter table iios_directory_request add constraint iios_directory_request_kind_check
  check (kind in ('add_person','claim_guardian','add_class','set_class_teacher','add_to_class',
                  'add_to_class_many','remove_from_class','deactivate_person','link_guardian_ogc',
                  'open_center','provision_org'));
