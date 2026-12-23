-- GU-1 (owner 23/12): an existing parent claims more children (siblings); verified as usual (D-14).
alter table iios_directory_request drop constraint iios_directory_request_kind_check;
alter table iios_directory_request add constraint iios_directory_request_kind_check
  check (kind in ('add_person','claim_guardian','add_class','set_class_teacher','add_to_class',
                  'remove_from_class','deactivate_person','link_guardian_ogc','open_center',
                  'provision_org'));
