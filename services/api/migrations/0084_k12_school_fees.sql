-- K12-4d (owner 29/12): a K-12 school's fees for the year (learned from EduOS's fee schedules,
-- code only). Items per year and grades, approved by an org admin who did not propose them;
-- optional extras with sign-ups; per-learner discounts, approved the same way. Invoices are
-- OGC's existing ones: an invoice line now carries either a course fee line or a school fee item.
create table k12_fee_item (
  org_id       uuid not null,
  id           uuid not null,
  year_id      uuid not null,
  grade_ids    uuid[] not null default '{}',
  category     text not null check (category in ('tuition', 'enrolment', 'facilities', 'bus', 'meal', 'uniform', 'activity', 'exam', 'boarding', 'other')),
  name         text not null check (char_length(name) between 1 and 160),
  amount_vnd   bigint not null check (amount_vnd between 1000 and 2000000000),
  period       text not null check (char_length(period) between 1 and 40),
  due_date     date not null,
  optional     boolean not null default false,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'retired')),
  proposed_by  text not null,
  proposed_by_name text not null,
  proposed_at  timestamptz not null,
  decided_by   text,
  decided_at   timestamptz,
  primary key (org_id, id),
  foreign key (org_id, year_id) references k12_year (org_id, id)
);
create table k12_fee_optin (
  org_id     uuid not null,
  item_id    uuid not null,
  learner_id text not null,
  set_by     text not null,
  set_at     timestamptz not null,
  primary key (org_id, item_id, learner_id),
  foreign key (org_id, item_id) references k12_fee_item (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
create table k12_fee_discount (
  org_id      uuid not null,
  id          uuid not null,
  year_id     uuid not null,
  learner_id  text not null,
  kind        text not null check (kind in ('percent', 'amount')),
  value       bigint not null check (value > 0),
  applies_to  text not null check (applies_to in ('tuition', 'all')),
  reason      text not null check (reason in ('sibling', 'scholarship', 'staff', 'early_payment', 'other')),
  note        text check (char_length(note) <= 300),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'retired')),
  proposed_by text not null,
  proposed_by_name text not null,
  proposed_at timestamptz not null,
  decided_by  text,
  decided_at  timestamptz,
  primary key (org_id, id),
  check (kind <> 'percent' or value <= 100),
  foreign key (org_id, year_id) references k12_year (org_id, id),
  foreign key (org_id, learner_id) references learner (org_id, id)
);
-- an invoice line: a course fee line (language schools) or a school fee item (K-12)
alter table invoice_line drop constraint invoice_line_pkey;
alter table invoice_line alter column fee_line_id drop not null;
alter table invoice_line add column k12_item_id uuid;
alter table invoice_line add constraint invoice_line_one_source check ((fee_line_id is null) <> (k12_item_id is null));
alter table invoice_line add constraint invoice_line_k12_item foreign key (org_id, k12_item_id) references k12_fee_item (org_id, id);
create unique index invoice_line_fee_line on invoice_line (org_id, invoice_id, fee_line_id) where fee_line_id is not null;
create unique index invoice_line_k12_item_one on invoice_line (org_id, invoice_id, k12_item_id) where k12_item_id is not null;
do $$ declare t text; begin
  foreach t in array array['k12_fee_item', 'k12_fee_optin', 'k12_fee_discount'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
    execute format('grant select, insert, update, delete on %I to ogc_app', t);
  end loop;
end $$;
