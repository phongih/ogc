-- Tuition paid by bank transfer, recorded automatically (OGC-ADR-055, owner 20/12). Each
-- organization receives tuition into ONE bank account and may connect its own SePay: transfers
-- whose memo names a tuition invoice (INV-…) become payments (a receipt each), exactly as if staff
-- had recorded them; anything else waits for staff. Parents see "paid" on their Tuition page;
-- staff get an in-app notice. Everything stays in the organization (RLS); the SePay secret is
-- stored encrypted (AES-256-GCM with a server key the database never sees).

create table org_payment_account (
  org_id          uuid primary key,
  bank_bin        text not null default '' check (bank_bin ~ '^([0-9]{6})?$'),
  account_no      text not null default '' check (account_no ~ '^[0-9A-Za-z]{0,19}$'),
  account_name    text not null default '' check (length(account_name) <= 50),
  sepay_secret    bytea check (sepay_secret is null or octet_length(sepay_secret) between 29 and 300),
  webhook_token   text not null unique check (webhook_token ~ '^[0-9a-f]{40}$'),
  updated_by      text not null,
  updated_at      timestamptz not null default now()
);

-- The webhook URL carries a random token; SePay calls it without any grant, so the API finds the
-- organization through this table (readable by the API role without an organization scope).
create table org_webhook_route (
  token  text primary key check (token ~ '^[0-9a-f]{40}$'),
  org_id uuid not null unique
);

create table bank_txn (
  org_id       uuid not null,
  id           uuid not null,
  provider     text not null check (provider in ('sepay')),
  provider_id  bigint not null,
  txn_at       timestamp not null,
  gateway      text not null default '' check (length(gateway) <= 60),
  amount_vnd   bigint not null check (amount_vnd between 0 and 100000000000),
  applied_vnd  bigint not null default 0 check (applied_vnd >= 0 and applied_vnd <= amount_vnd),
  content      text not null default '' check (length(content) <= 500),
  reference    text not null default '' check (length(reference) <= 80),
  status       text not null check (status in ('applied', 'unmatched', 'assigned', 'ignored')),
  reason       text check (reason in ('no_invoice', 'ambiguous', 'overpaid', 'invoice_closed')),
  invoice_id   text,
  receipt_no   text,
  handled_by   text check (length(handled_by) <= 128),
  received_at  timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, provider, provider_id),
  foreign key (org_id, invoice_id) references invoice (org_id, id)
);
create index bank_txn_open on bank_txn (org_id, received_at desc) where status = 'unmatched';

-- In-app notices for center staff (shown with the Decision Engine's notifications).
create table staff_notice (
  org_id  uuid not null,
  id      bigserial,
  kind    text not null check (kind in ('payment_received', 'payment_to_check')),
  text    text not null check (length(text) <= 300),
  at      timestamptz not null default now(),
  read    boolean not null default false,
  primary key (org_id, id)
);
create index staff_notice_recent on staff_notice (org_id, at desc);

do $$
declare t text;
begin
  foreach t in array array['org_payment_account', 'bank_txn', 'staff_notice'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update (bank_bin, account_no, account_name, sepay_secret, updated_by, updated_at) on org_payment_account to ogc_app;
grant update (status, reason, applied_vnd, invoice_id, receipt_no, handled_by, updated_at) on bank_txn to ogc_app;
grant update (read) on staff_notice to ogc_app;
grant usage on sequence staff_notice_id_seq to ogc_app;

alter table org_webhook_route enable row level security;
alter table org_webhook_route force row level security;
create policy org_webhook_route_lookup on org_webhook_route for select using (true);
create policy org_webhook_route_add on org_webhook_route for insert with check (org_id = ogc_current_org());
revoke all on org_webhook_route from public;
grant select, insert on org_webhook_route to ogc_app;
