-- C-5 (owner 21/12): the school's mascot on its learners' lessons — a name and an image of the
-- school's library (media_image). No row → OGC's own mascot. Staff with brand:manage set it.
create table school_mascot (
  org_id     uuid primary key,
  name       text not null check (length(name) between 1 and 40),
  image_id   uuid,
  updated_by text not null,
  updated_at timestamptz not null
);
alter table school_mascot enable row level security;
alter table school_mascot force row level security;
create policy school_mascot_tenant on school_mascot
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on school_mascot from public;
grant select, insert, update, delete on school_mascot to ogc_app;
