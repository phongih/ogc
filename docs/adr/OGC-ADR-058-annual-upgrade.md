# OGC-ADR-058 — A school upgrades itself to a 12-month plan

Status: accepted (owner, 20/12/2026)

## Context

Trial schools (ADR-057) need a way to become paying customers without OGC's staff doing it by
hand. OGC's plans have a monthly price (ADR-053). SePay already records OGC's incoming transfers
and matches them to invoices by number (ADR-054).

The owner's choices:

- **Term:** 12 months only.
- **Price:** the plan's monthly price × 12, less one discount that OGC sets.
- **Activation:** the plan is active as soon as SePay reports the payment.
- **End of plan:** a warning starts 30 days before the end, and the school renews itself.
  Nothing is locked.

## Decision

1. **Plan & payment page.** A school's admin opens `/plan` (`GET /v1/me/subscription`) and sees:
   - its status (trial or plan) and its end date;
   - its usage, as counts;
   - the active paid plans, each with its 12-month price. A plan smaller than the school's
     current usage cannot be chosen.

   The OGC Platform organization itself has no such page.
2. **Checkout.** `POST /v1/me/subscription/checkout {planCode}` issues one OGC invoice in the
   platform organization:
   - `term_months = 12`;
   - amount `annualPrice(monthly, discount)`, rounded to 1,000 ₫;
   - the usual number `PREFIX-YYYYMM-NNN` and the usual due date.

   Each school has one open 12-month invoice: choosing again voids the unpaid one. The page shows
   the VietQR code, with the invoice number as the transfer note. The page then checks every 5 s
   for the payment.
3. **Activation.** `activateIfAnnual` runs in the same transaction as every way an invoice gets
   paid: the SePay webhook, an assigned transfer, or a payment recorded by hand. It:
   - sets the customer to `active` on the invoice's plan;
   - sets `paid_until = max(paid day, old paid_until + 1) + 12 months − 1 day`, so a renewal paid
     early extends from the old end;
   - adds a `subscription_paid` notice for super admins.
4. **No double billing.** Monthly invoice generation skips a customer whose `paid_until` covers
   the month.
5. **Warning.** `GET /v1/me/trial` also returns `renewal` from 30 days before `paid_until`. The
   banner then links to `/plan`. Nothing is locked.
6. **Discount setting.** The discount is `biz_settings.annual_discount_pct` (0–50), set on OGC
   business → Settings.

## Consequences

- **One invoice per month.** A customer may have only one live invoice per month, an existing
  rule. So a school cannot buy a second 12-month plan in the month it bought the first; the page
  says to contact OGC.
- **Not yet handled:** VAT and e-invoices, refunds, and changing plan mid-term (no proration).
