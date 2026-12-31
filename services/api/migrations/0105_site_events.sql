-- WS-3 (owner 31/12): events on the school website and their registrations; the enquiry form
-- writes leads of the admissions pipeline (no table here). An event is a page of the site whose
-- versions keep its time, place and registration settings. A registration holds a parent's
-- name and phone (with consent, version event-v1), the child's name, and is erased 12 months
-- after the event ends; only staff of the website and admissions see it.
alter table site_page drop constraint site_page_kind_check;
alter table site_page add constraint site_page_kind_check check (kind in ('page', 'post', 'event'));
alter table site_page add column event jsonb;
alter table site_page_version add column event jsonb;

create table site_registration (
  org_id       uuid not null,
  id           uuid not null,
  page_id      uuid not null,
  parent_name  text not null check (char_length(parent_name) between 2 and 60),
  phone        text not null check (char_length(phone) <= 20),
  email        text check (char_length(email) <= 120),
  learner_name text not null check (char_length(learner_name) between 2 and 60),
  grade        text check (char_length(grade) <= 60),
  guests       int not null default 0 check (guests between 0 and 5),
  note         text check (char_length(note) <= 280),
  consent      text not null,
  consent_at   timestamptz not null,
  status       text not null check (status in ('registered', 'waitlist', 'attended', 'cancelled')),
  lead_id      text,
  created_at   timestamptz not null,
  purge_at     timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, page_id) references site_page (org_id, id) on delete cascade
);
create index site_registration_page on site_registration (org_id, page_id, created_at);
create unique index site_registration_once on site_registration (org_id, page_id, phone, lower(learner_name));
alter table site_registration enable row level security;
alter table site_registration force row level security;
create policy site_registration_tenant on site_registration
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on site_registration from public;
grant select, insert, update, delete on site_registration to ogc_app;
