-- CH-1 (owner 02/01/2027, design claude/OGC_Chat_thiet_ke.md): staff chat — one-to-one, groups and
-- channels (whole school, a programme's teachers, a department's roles, or chosen people), plain
-- messages and block announcements with "I have read this". Staff and teachers only: learners
-- and parents have no chat. Audits keep ids, never the words.
create table chat_thread (
  org_id      uuid not null,
  id          uuid not null,
  kind        text not null check (kind in ('direct', 'group', 'channel')),
  title       text check (char_length(title) between 1 and 120),
  about       text check (char_length(about) <= 300),
  direct_key  text,
  -- channels: who reads, kept in sync: { all: bool, programmes: uuid[], roles: text[] }
  audience    jsonb,
  post_policy text not null default 'all' check (post_policy in ('all', 'posters')),
  last_seq    bigint not null default 0,
  last_at     timestamptz,
  created_by  text not null,
  created_at  timestamptz not null,
  archived_at timestamptz,
  primary key (org_id, id),
  check ((kind = 'direct') = (direct_key is not null)),
  check (kind = 'direct' or title is not null)
);
create unique index chat_thread_direct on chat_thread (org_id, direct_key) where kind = 'direct';

create table chat_member (
  org_id        uuid not null,
  thread_id     uuid not null,
  principal_id  text not null check (char_length(principal_id) between 1 and 128),
  role          text not null default 'member' check (role in ('owner', 'poster', 'member')),
  -- 'audience': added by the channel's audience (and taken off when they leave it)
  source        text not null default 'manual' check (source in ('manual', 'audience')),
  last_read_seq bigint not null default 0,
  joined_at     timestamptz not null,
  left_at       timestamptz,
  primary key (org_id, thread_id, principal_id),
  foreign key (org_id, thread_id) references chat_thread (org_id, id)
);
create index chat_member_me on chat_member (org_id, principal_id) where left_at is null;

create table chat_message (
  org_id      uuid not null,
  id          uuid not null,
  thread_id   uuid not null,
  seq         bigint not null,
  author_pid  text not null,
  author_name text not null check (char_length(author_name) between 1 and 120),
  kind        text not null check (kind in ('text', 'announcement')),
  body        text not null check (char_length(body) between 1 and 20000),
  blocks      jsonb,
  confirm     boolean not null default false,
  created_at  timestamptz not null,
  edited_at   timestamptz,
  deleted_at  timestamptz,
  deleted_by  text,
  primary key (org_id, id),
  unique (org_id, thread_id, seq),
  foreign key (org_id, thread_id) references chat_thread (org_id, id),
  check ((kind = 'announcement') = (blocks is not null))
);

create table chat_confirm (
  org_id       uuid not null,
  message_id   uuid not null,
  principal_id text not null,
  at           timestamptz not null,
  primary key (org_id, message_id, principal_id),
  foreign key (org_id, message_id) references chat_message (org_id, id)
);

do $$ declare t text; begin
  foreach t in array array['chat_thread', 'chat_member', 'chat_message', 'chat_confirm'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update on %I to ogc_app', t);
  end loop;
end $$;
