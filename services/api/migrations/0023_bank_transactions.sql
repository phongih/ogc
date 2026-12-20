-- Automatic payment matching (OGC-ADR-054, owner 20/12): SePay watches the bank account that
-- receives OGC's invoices and posts every incoming transfer to OGC. A transfer whose memo carries
-- an unpaid invoice number, for at least its amount, pays it; any other is kept for the platform
-- admin to assign or ignore. Outgoing transfers are never stored. Rows live in the platform
-- admin's organization, like the rest of OGC's business data (ADR-053).
create table biz_bank_txn (
  org_id          uuid not null,
  id              uuid not null,
  provider        text not null check (provider in ('sepay')),
  provider_id     bigint not null,
  txn_at          timestamp not null,            -- Viet Nam time, as the bank reports it
  gateway         text not null default '' check (length(gateway) <= 60),
  account_no      text not null default '' check (length(account_no) <= 40),
  amount_vnd      bigint not null check (amount_vnd between 0 and 100000000000),
  content         text not null default '' check (length(content) <= 500),
  reference       text not null default '' check (length(reference) <= 80),
  status          text not null check (status in ('matched', 'unmatched', 'assigned', 'ignored')),
  reason          text check (reason in ('no_invoice', 'amount_short', 'ambiguous', 'not_payable')),
  invoice_id      uuid,
  handled_by      text check (length(handled_by) <= 128),
  received_at     timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, provider, provider_id),
  foreign key (org_id, invoice_id) references biz_invoice (org_id, id),
  check ((status in ('matched', 'assigned')) = (invoice_id is not null))
);
create index biz_bank_txn_open on biz_bank_txn (org_id, received_at desc) where status = 'unmatched';

alter table biz_bank_txn enable row level security;
alter table biz_bank_txn force row level security;
create policy biz_bank_txn_tenant on biz_bank_txn using (org_id = ogc_current_org()) with check (org_id = ogc_current_org());
revoke all on biz_bank_txn from public;
grant select, insert on biz_bank_txn to ogc_app;
grant update (status, reason, invoice_id, handled_by, updated_at) on biz_bank_txn to ogc_app;
