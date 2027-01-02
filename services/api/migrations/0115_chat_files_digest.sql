-- CH-1b (owner 02/01/2027): staff chat — photos and files on the school's Shared Drive, and a daily
-- e-mail of unread messages.
--  - A message may be files only (an empty body).
--  - chat_file: ids only on Drive (ogc-chat/<org>/<thread>/<file id>); only the thread's members
--    get a link to read a file.
--  - chat_digest: one row per person who can get the e-mail (written when they post or are posted
--    to); 'off' turns it off; 'sent_at' is the last e-mail. Row level security, not forced: the
--    mail worker (owner role) lists the people of every organization, then reads each
--    organization's chat inside its tenant.
alter table chat_message drop constraint chat_message_body_check;
alter table chat_message add constraint chat_message_body_check
  check (char_length(body) between 0 and 20000);

create table chat_file (
  org_id      uuid not null,
  id          uuid not null,
  thread_id   uuid not null,
  message_id  uuid not null,
  author_pid  text not null,
  kind        text not null check (kind in ('photo', 'video', 'audio', 'file')),
  name        text not null check (char_length(name) between 1 and 200),
  mime        text not null check (char_length(mime) between 1 and 120),
  size        bigint not null check (size > 0),
  received    bigint not null default 0,
  state       text not null default 'uploading' check (state in ('uploading', 'ready')),
  session     text,
  drive_id    text,
  sort        int not null default 0,
  created_at  timestamptz not null,
  trashed_at  timestamptz,
  primary key (org_id, id),
  foreign key (org_id, message_id) references chat_message (org_id, id),
  foreign key (org_id, thread_id) references chat_thread (org_id, id)
);
create index chat_file_message on chat_file (org_id, message_id);

create table chat_digest (
  org_id       uuid not null,
  principal_id text not null check (char_length(principal_id) between 1 and 128),
  off          boolean not null default false,
  sent_at      timestamptz,
  primary key (org_id, principal_id)
);

alter table chat_file enable row level security;
alter table chat_file force row level security;
create policy chat_file_tenant on chat_file
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on chat_file from public;
grant select, insert, update on chat_file to ogc_app;

alter table chat_digest enable row level security;
create policy chat_digest_tenant on chat_digest
  using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on chat_digest from public;
grant select, insert, update on chat_digest to ogc_app;
