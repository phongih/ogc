-- OGC business management (OGC-ADR-053, owner 20/12): OGC sells to centers. The platform admin
-- keeps customers (organizations), tiered plans with limits, monthly invoices paid by bank
-- transfer (VietQR, recorded by hand) and a revenue report. Every row lives in the PLATFORM
-- ADMIN'S OWN organization (RLS as everywhere): customers never see these tables, and the
-- platform admin reads a customer's usage only as counts (learners, centers), never its data.

create table biz_plan (
  org_id       uuid not null,
  code         text not null check (code ~ '^[a-z0-9][a-z0-9-]{0,31}$'),
  name         text not null check (length(name) between 1 and 60),
  price_vnd    bigint not null check (price_vnd between 0 and 1000000000),
  max_learners int not null check (max_learners between 1 and 100000),
  max_centers  int not null check (max_centers between 1 and 1000),
  description  text not null default '' check (length(description) <= 300),
  active       boolean not null default true,
  sort         int not null default 0,
  updated_by   text not null,
  updated_at   timestamptz not null default now(),
  primary key (org_id, code)
);

create table biz_customer (
  org_id        uuid not null,
  customer_org  uuid not null,
  name          text not null check (length(name) between 2 and 80),
  status        text not null check (status in ('trial', 'active', 'suspended', 'churned')),
  plan_code     text,
  contact_name  text not null default '' check (length(contact_name) <= 120),
  contact_phone text not null default '' check (contact_phone ~ '^[0-9 +().-]{0,20}$'),
  contact_email text not null default '' check (length(contact_email) <= 254),
  tax_code      text not null default '' check (tax_code ~ '^([0-9]{10}(-[0-9]{3})?)?$'),
  notes         text not null default '' check (length(notes) <= 1000),
  started_on    date not null,
  trial_ends_on date,
  churned_on    date,
  created_by    text not null,
  updated_at    timestamptz not null default now(),
  primary key (org_id, customer_org),
  foreign key (org_id, plan_code) references biz_plan (org_id, code)
);

create table biz_invoice (
  org_id       uuid not null,
  id           uuid not null,
  number       text not null check (number ~ '^[A-Z0-9-]{4,30}$'),
  customer_org uuid not null,
  period       text not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  plan_code    text not null,
  plan_name    text not null,
  amount_vnd   bigint not null check (amount_vnd between 0 and 1000000000),
  status       text not null default 'issued' check (status in ('issued', 'paid', 'void')),
  issued_on    date not null,
  due_on       date not null,
  paid_on      date,
  paid_method  text check (paid_method in ('transfer', 'cash', 'other')),
  paid_ref     text check (length(paid_ref) <= 80),
  void_reason  text check (length(void_reason) <= 200),
  created_by   text not null,
  updated_at   timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, number),
  foreign key (org_id, customer_org) references biz_customer (org_id, customer_org),
  check ((status = 'paid') = (paid_on is not null))
);
-- one live invoice per customer and month
create unique index biz_invoice_one_per_period on biz_invoice (org_id, customer_org, period) where status <> 'void';

-- Where customers pay: one bank account (VietQR), invoice numbering and payment terms.
create table biz_settings (
  org_id         uuid primary key,
  bank_bin       text not null default '' check (bank_bin ~ '^([0-9]{6})?$'),
  account_no     text not null default '' check (account_no ~ '^[0-9A-Za-z]{0,19}$'),
  account_name   text not null default '' check (length(account_name) <= 50),
  invoice_prefix text not null default 'OGC' check (invoice_prefix ~ '^[A-Z0-9]{2,8}$'),
  due_days       int  not null default 7 check (due_days between 0 and 60),
  updated_by     text not null,
  updated_at     timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['biz_plan', 'biz_customer', 'biz_invoice', 'biz_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert on %I to ogc_app', t);
  end loop;
end $$;
grant update (name, price_vnd, max_learners, max_centers, description, active, sort, updated_by, updated_at) on biz_plan to ogc_app;
grant update (name, status, plan_code, contact_name, contact_phone, contact_email, tax_code, notes, trial_ends_on, churned_on, updated_at) on biz_customer to ogc_app;
grant update (status, paid_on, paid_method, paid_ref, void_reason, updated_at) on biz_invoice to ogc_app;
grant update (bank_bin, account_no, account_name, invoice_prefix, due_days, updated_by, updated_at) on biz_settings to ogc_app;
