-- A2b-3: the exact consent text a guardian is shown. The kernel keeps only its SHA-256
-- (authz.consent_texts) and checks it when the consent is recorded; IIOS keeps the body so it
-- can show the very text whose hash the guardian accepts. One current version per purpose.
create table iios_consent_text (
  org_id     uuid not null,
  purpose    text not null,
  version    text not null,
  sha256     text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  body       text not null,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (org_id, purpose, version)
);
create unique index iios_consent_text_current on iios_consent_text (org_id, purpose) where is_current;
