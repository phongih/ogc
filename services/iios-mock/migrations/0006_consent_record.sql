-- OGC-ADR-050: the CENTER records a parent's consent (on paper, by Zalo, in person, by phone),
-- so a parent needs no account. A staff member records it with how it was obtained; it can be
-- withdrawn. A learner may sign in with either this record or a consent the parent gave from
-- their own account (authz.consents in the kernel, unchanged). One active record per learner.
create table iios_consent_record (
  id            bigserial primary key,
  org_id        uuid not null,
  learner       text not null,
  guardian_name text not null default '',
  method        text not null check (method in ('paper','zalo','in_person','phone','other')),
  note          text not null default '',
  text_version  text,
  recorded_by   text not null,
  recorded_at   timestamptz not null default now(),
  revoked_at    timestamptz,
  revoked_by    text
);
create unique index iios_consent_record_active on iios_consent_record (org_id, learner) where revoked_at is null;
