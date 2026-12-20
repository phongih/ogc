-- OGC-ADR-051: the center wizard queues one `open_center` request; the worker creates the center in
-- the kernel (and staff center grants), then in OGC (details, rooms, staff, courses).
alter table iios_directory_request drop constraint iios_directory_request_kind_check;
alter table iios_directory_request add constraint iios_directory_request_kind_check
  check (kind in ('add_person','add_class','set_class_teacher','add_to_class','remove_from_class',
                  'deactivate_person','link_guardian_ogc','open_center'));
