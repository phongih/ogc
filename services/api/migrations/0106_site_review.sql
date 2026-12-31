-- WS-5 (owner 31/12, design doc OGC_Website_CMS_thiet_ke.md §6): "Soạn" and "Duyệt & Công bố" are
-- two permissions, like Course Studio. An editor sends a draft for review; it is locked until a
-- publisher (not the person who sent it) publishes it or asks for changes with a note, or the
-- draft is withdrawn. Every step is kept in an append-only history.
alter table site_page
  add column review_state text check (review_state in ('review', 'changes')),
  add column review_by    text,
  add column review_name  text check (char_length(review_name) <= 120),
  add column review_at    timestamptz,
  add column review_note  text check (char_length(review_note) <= 600);

create table site_page_review (
  org_id   uuid not null,
  page_id  uuid not null,
  seq      int not null,
  action   text not null check (action in ('submitted', 'withdrawn', 'approved', 'changes', 'unpublished')),
  by_id    text not null,
  by_name  text not null check (char_length(by_name) <= 120),
  at       timestamptz not null,
  version  int,
  note     text check (char_length(note) <= 600),
  primary key (org_id, page_id, seq),
  foreign key (org_id, page_id) references site_page (org_id, id) on delete cascade
);
-- the history is never edited (a deleted page takes its history with it)
create function site_page_review_fixed() returns trigger language plpgsql as $$
begin
  raise exception 'the review history is fixed';
end $$;
create trigger site_page_review_fixed before update on site_page_review
  for each row execute function site_page_review_fixed();
alter table site_page_review enable row level security;
alter table site_page_review force row level security;
create policy site_page_review_tenant on site_page_review
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on site_page_review from public;
grant select, insert, delete on site_page_review to ogc_app;
