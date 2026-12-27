-- AR-1 (owner 27/12): a policy attachment belongs to a member of one organization — principal
-- labels are unique within an organization only (the kernel keys principals by organization).
alter table iios_attachment drop constraint iios_attachment_pkey;
alter table iios_attachment add primary key (org_id, principal_id);
