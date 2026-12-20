-- A school upgrades itself from the trial to a 12-month plan and pays by transfer
-- (OGC-ADR-058, owner 20/12). OGC's records stay in the OGC Platform organization.
--  - the 12-month price is the plan's monthly price × 12, less one discount set by OGC;
--  - the invoice covers 12 months (term_months = 12); SePay's payment activates the plan at once
--    and sets paid_until (renewals extend it from the old end date);
--  - expiry only warns (from 30 days before).
alter table biz_settings add column annual_discount_pct int not null default 0 check (annual_discount_pct between 0 and 50);
alter table biz_invoice add column term_months int not null default 1 check (term_months in (1, 12));
alter table biz_customer add column paid_until date;

grant update (annual_discount_pct) on biz_settings to ogc_app;
grant update (paid_until) on biz_customer to ogc_app;

-- super admins are told when a school pays for its plan
alter table staff_notice drop constraint staff_notice_kind_check;
alter table staff_notice add constraint staff_notice_kind_check
  check (kind in ('payment_received', 'payment_to_check', 'signup_request', 'subscription_paid'));
