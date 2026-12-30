-- PF-1 (owner 30/12): Portfolio as a module (design: OGC_Portfolio_thiet_ke.md). SP-5a's tables
-- grow in place, so every id stays (IB-3's evidence links keep pointing at the same posts):
--   item  -> post: one post for one or many students (post_learner), multimodal media, sharing
--            with students and with families set apart, a status (a student's post waits for a
--            teacher before families see it), the school year it belongs to;
--   file  -> media: photo, video, audio (voice notes), file, or an outside link (Drive, OneDrive);
--   comments and hearts per (post, student), so a group post never shows one family another's.
-- Moving the rows: the owner runs this, and forced row-level security hides every row from it
-- (no organization is set). For this transaction only, the tables it reads and writes are not
-- forced; the end of the file forces them again.
alter table k12_portfolio_item no force row level security;
alter table k12_portfolio_file no force row level security;
alter table k12_portfolio_setting no force row level security;
alter table k12_class no force row level security;
alter table k12_enrolment no force row level security;
alter table k12_year no force row level security;

alter table k12_portfolio_item rename to k12_portfolio_post;
alter policy k12_portfolio_item_tenant on k12_portfolio_post rename to k12_portfolio_post_tenant;

alter table k12_portfolio_post
  add column status text not null default 'published'
    check (status in ('draft', 'pending', 'returned', 'published')),
  add column share_students boolean not null default false,
  add column share_families boolean not null default false,
  add column year_id uuid,
  add column review_note text check (char_length(review_note) <= 1000),
  add column reviewed_by text,
  add column reviewed_name text check (char_length(reviewed_name) <= 120),
  add column reviewed_at timestamptz,
  add column published_at timestamptz;
update k12_portfolio_post
   set share_students = privacy = 'all',
       share_families = privacy in ('all', 'family'),
       published_at = created_at;
update k12_portfolio_post p set year_id = k.year_id
  from k12_class k where k.org_id = p.org_id and k.class_id = p.class_id;
update k12_portfolio_post p set year_id = (
  select e.year_id from k12_enrolment e join k12_year y on y.org_id = e.org_id and y.id = e.year_id
   where e.org_id = p.org_id and e.learner_id = p.learner_id
   order by y.is_current desc, y.starts_on desc limit 1)
 where p.year_id is null;

create table k12_portfolio_post_learner (
  org_id     uuid not null,
  post_id    uuid not null,
  learner_id text not null,
  -- the student's (or their teacher's) pick for their portfolio
  starred    boolean not null default false,
  primary key (org_id, post_id, learner_id),
  foreign key (org_id, post_id) references k12_portfolio_post (org_id, id) on delete cascade,
  foreign key (org_id, learner_id) references learner (org_id, id) on delete cascade
);
create index k12_portfolio_post_learner_by on k12_portfolio_post_learner (org_id, learner_id);
alter table k12_portfolio_post_learner enable row level security;
insert into k12_portfolio_post_learner (org_id, post_id, learner_id, starred)
  select org_id, id, learner_id, starred from k12_portfolio_post;

alter table k12_portfolio_file rename to k12_portfolio_media;
alter policy k12_portfolio_file_tenant on k12_portfolio_media rename to k12_portfolio_media_tenant;
alter table k12_portfolio_media rename column item_id to post_id;
alter table k12_portfolio_media drop constraint if exists k12_portfolio_file_check;
alter table k12_portfolio_media
  alter column mime drop not null,
  alter column size drop not null,
  add column kind text,
  add column url text check (url ~ '^https://' and char_length(url) <= 1000),
  add column sort int not null default 0;
update k12_portfolio_media set kind = case
  when mime like 'image/%' then 'photo'
  when mime like 'video/%' then 'video'
  when mime like 'audio/%' then 'audio'
  else 'file' end;
insert into k12_portfolio_media (org_id, id, post_id, name, mime, size, state, received, kind, url, sort, created_at)
  select org_id, gen_random_uuid(), id, left(url, 200), null, null, 'ready', 0, 'link', url, 100, created_at
    from k12_portfolio_post where url is not null;
alter table k12_portfolio_media
  alter column kind set not null,
  add constraint k12_portfolio_media_kind check (kind in ('photo', 'video', 'audio', 'file', 'link')),
  add constraint k12_portfolio_media_shape check (
    (kind = 'link' and url is not null and drive_id is null and size is null and state = 'ready')
    or (kind <> 'link' and url is null and mime is not null and size is not null
        and (state = 'ready') = (drive_id is not null)));

drop index if exists k12_portfolio_item_learner;
alter table k12_portfolio_post
  drop column learner_id,
  drop column kind,
  drop column url,
  drop column privacy,
  drop column starred;
create index k12_portfolio_post_feed on k12_portfolio_post (org_id, status, created_at desc);
create index k12_portfolio_post_class on k12_portfolio_post (org_id, class_id, created_at desc);

-- one thread per (post, student): a family reads only its own child's thread
create table k12_portfolio_comment (
  org_id      uuid not null,
  id          uuid not null,
  post_id     uuid not null,
  learner_id  text not null,
  body        text not null check (char_length(body) between 1 and 2000),
  author_pid  text not null,
  author_name text not null check (char_length(author_name) <= 120),
  author_role text not null check (author_role in ('staff', 'teacher', 'learner', 'guardian')),
  created_at  timestamptz not null,
  hidden_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, post_id, learner_id)
    references k12_portfolio_post_learner (org_id, post_id, learner_id) on delete cascade
);
create index k12_portfolio_comment_thread on k12_portfolio_comment (org_id, post_id, learner_id, created_at);
create table k12_portfolio_reaction (
  org_id       uuid not null,
  post_id      uuid not null,
  learner_id   text not null,
  principal_id text not null,
  author_name  text not null check (char_length(author_name) <= 120),
  created_at   timestamptz not null,
  primary key (org_id, post_id, learner_id, principal_id),
  foreign key (org_id, post_id, learner_id)
    references k12_portfolio_post_learner (org_id, post_id, learner_id) on delete cascade
);

alter table k12_portfolio_setting
  add column share_students boolean not null default false,
  add column share_families boolean not null default true;
update k12_portfolio_setting
   set share_students = default_privacy = 'all',
       share_families = default_privacy in ('all', 'family');
alter table k12_portfolio_setting drop column default_privacy;

do $$ declare t text; begin
  foreach t in array array['k12_portfolio_post_learner', 'k12_portfolio_comment', 'k12_portfolio_reaction'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;

alter table k12_portfolio_post force row level security;
alter table k12_portfolio_media force row level security;
alter table k12_portfolio_setting force row level security;
alter table k12_class force row level security;
alter table k12_enrolment force row level security;
alter table k12_year force row level security;
