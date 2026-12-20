# OGC-ADR-054: Automatic payment matching with SePay

- Status: accepted (owner, 20/12/2026)
- Builds on: ADR-053 (OGC business management, VietQR invoices)

## Context

Customers pay OGC invoices by scanning the invoice's VietQR code. The owner marked each payment
by hand and asked for payments to be recorded automatically. The owner chose SePay, which
watches a bank account and posts each transaction to a webhook.

## Decision

1. **Endpoint.** `POST /v1/public/sepay/webhook` is public, because SePay calls it, and
   answers 404 unless configured. Configuration is in the API env:
   - `OGC_SEPAY_SECRET`: the webhook's HMAC key;
   - `OGC_SEPAY_ORG_ID`: the organization that holds OGC's business data.
2. **Trust.**
   - SePay signs `{X-SePay-Timestamp}.{raw body}` with HMAC-SHA256 (`X-SePay-Signature: sha256=<hex>`).
   - OGC checks that signature over the exact bytes, in constant time.
   - OGC refuses timestamps more than 5 minutes off.
   - Nothing is read or stored before the check passes.
3. **Once only.** Each SePay transaction id is stored once (`biz_bank_txn`, unique per provider
   id). SePay's retries and manual replays find the row and change nothing. OGC answers
   `{"success": true}` so SePay stops retrying.
4. **Money out** is never stored.
5. **Matching.**
   - The memo is compared with the unpaid invoices' numbers, ignoring case, spaces and dashes,
     because many banks drop them. A longer number never matches: `OGC202612001` does not match
     `OGC2026120012`.
   - Exactly one invoice named, with the amount at least the invoice's: the invoice is paid, with
     method transfer, the bank's date and reference `SePay <bank ref>`. The payment is audited as
     `business:invoice-autopay`.
   - Otherwise the transfer is **unmatched**, with a reason: no number, amount short, or several
     numbers. The platform admin assigns it to an unpaid invoice or marks it "not an OGC
     payment". Both choices are audited.
6. **UI.**
   - *Cài đặt thanh toán* shows whether SePay is connected, the webhook URL and the steps.
   - *Hoá đơn* lists transfers to check.
   - *Tổng quan* counts them under *Cần chú ý*.

## Consequences

- The bank account SePay watches also receives transfers unrelated to OGC. Their amount, memo
  and bank reference are stored, in the platform admin's organization only, until ignored. They
  are never shown to customers.
- An overpayment still pays the invoice. The difference is not tracked.
- The webhook goes through nginx's `location /v1/`, whose 64k limit is plenty.
