# OGC-ADR-053: OGC business management (OGC sells to centers)

- Status: accepted (owner, 20/12/2026)
- Builds on: ADR-051 (organization wizard), ADR-052 (multi-organization sign-in)

## Context

OGC now serves more than one organization. The owner, as platform operator, needs to manage
centers as customers. Choices made on 20/12:

| Question | Decision |
|---|---|
| For whom | OGC as a vendor selling to centers (not a per-center dashboard) |
| First round | Customer list · Plans & limits · Invoices & collection · Revenue report |
| Payment | **Bank transfer with a VietQR code, recorded by hand**. No payment gateway |
| Pricing | **Fixed tiered plans**: each plan has a monthly price and learner/center limits |

## Decision

1. **Who.** Platform admins only: `OGC_PLATFORM_ADMINS` who are also org admins (as ADR-051).
2. **Where the data lives.** All of it is in the platform admin's own organization
   (`biz_plan`, `biz_customer`, `biz_invoice`, `biz_settings`), with forced RLS as everywhere.
   Customers never see these tables.
3. **Usage.** Learners and centers are read as **two counts**, each in a transaction scoped to
   that customer. No row of a customer's data leaves its organization. In this round, being over
   a plan's limits only shows a warning; nothing is blocked.
4. **Customers.** Only known organizations can be added: the platform admin's own, provisioned
   wizard drafts, and public organizations.
   - Status is trial, active, suspended or churned. Churn is dated automatically.
   - Each customer has contact details, a tax code and notes.
5. **Invoices.**
   - "Issue the month" creates one invoice per **active** customer with a plan, using the plan's
     price at that moment.
   - Numbers look like `OGC-YYYYMM-NNN`. There is at most one live invoice per customer per month.
     A voided invoice frees the month.
   - The due date is the issue date plus the configured payment days.
   - Payment is recorded by hand (date, method, bank reference). Paid and voided invoices are
     final.
6. **VietQR.**
   - The server builds the NAPAS EMVCo payload: bank BIN, account, amount, and the invoice number
     as purpose, with a CRC-16 checksum.
   - The browser draws the QR code with a small built-in encoder (byte mode, level M), checked to
     match OpenCV's encoder module for module and to decode.
   - No external image service is used.
7. **Report.** MRR (sum of active customers' plan prices), customers by status, outstanding and
   overdue amounts, and for the last 12 months: invoiced, collected, new customers, churned.

## Consequences

- Money is tracked in whole VND. VAT and e-invoices (hoá đơn điện tử) are not handled. If
  needed, the owner issues them outside OGC.
- Not in this ADR: payment gateways (PayOS, VNPay, MoMo), enforcing limits, suspending sign-in for
  suspended customers, proration, and sending invoices by e-mail.
