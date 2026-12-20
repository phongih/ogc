# OGC-ADR-055: Tuition paid by bank transfer, recorded automatically

- Status: accepted (owner, 20/12/2026)
- Builds on: ADR-053/054 (VietQR, SePay for OGC's own invoices), the billing domain (22/11)

## Context

The owner tested automatic matching on OGC's own invoices and asked for the same on tuition.
Choices made on 20/12:
- **one bank account per organization** (not one per center);
- when a payment arrives, **parents and learners see it as paid**, and **staff get an in-app notice**.

## Decision

1. **Account.** The org admin sets one bank account (`org_payment_account`). Tuition invoices,
   both the staff list and the payer's Tuition page, carry a **VietQR code for the amount still
   owed**, with the invoice number (`INV-…`) as the transfer note.
2. **SePay per organization.**
   - Each organization connects its own SePay. Its webhook key is stored **encrypted**
     (AES-256-GCM, a key bound to the organization) with `OGC_SECRETS_KEY`, which only the API
     process holds.
   - SePay calls `POST /v1/public/sepay/t/<token>`, where the token is 40 random hex characters
     per organization. `org_webhook_route` maps the token to its organization; no other row is
     readable without an organization scope.
   - Signature, replay window, one row per SePay id, and ignoring money out work exactly as in
     ADR-054.
3. **Recording.** A transfer that names exactly one open invoice becomes a payment through
   **the same function staff use at the desk** (`recordPayment`): one receipt, method
   `bank_transfer`, recorded by "SePay (tự động)", and the lead is marked paid when the transfer
   settles a first invoice. Instalments work naturally.
   - **More than owed:** the balance is paid, and the transfer waits for staff with the rest
     (`overpaid`). The refund happens outside OGC.
   - **No number or several numbers:** the transfer waits for staff. Staff record it on any open
     invoice (up to what is left on both sides) or ignore it. Everything is audited.
4. **Notices.**
   - `staff_notice` rows ("Đã nhận … cho INV-… — phiếu thu RC-…", "Có chuyển khoản … cần kiểm
     tra") appear in staff's notification bell, next to the Decision Engine's.
   - Parents see the receipt on their Tuition page. While a QR code is open, the page checks every
     5 seconds and says when the payment arrived.
5. **Privacy.** A transfer's memo often names a child. It stays in the organization (RLS) and is
   shown only to staff who manage billing.

## Consequences

- `OGC_SECRETS_KEY` (64 hex characters) must be set in `api.env` before an organization can
  connect SePay. If it is lost, organizations re-enter their key.
- Not in this ADR: one account per center, automatic refunds, and notifying parents outside OGC
  (Zalo, SMS).
