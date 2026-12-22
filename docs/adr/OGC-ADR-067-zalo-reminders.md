# OGC-ADR-067: Reminders by Zalo

- Status: accepted (owner, 22/12/2026), step Z-1
- Context: learners and guardians have no notification bell; letters (L-1), due courses (C-4),
  tuition and schedule changes show only when they open OGC. Since 01/01/2026 Zalo sends proactive
  business messages as ZBS template messages (pre-approved templates, charged per message), by
  phone number or by the user's id for the OA.

## Decision (owner's choices)
- **By phone number**, from **one OGC Official Account** for every school.
- **Recipients:** guardians, and learners aged **16 or over**. Never younger learners.
- **Events:** a new letter, a course due soon (3 days) or overdue (once, up to 7 days late),
  tuition due within 3 days and unpaid, a session moved or a make-up booked.

## Design
- `notify_contact` (migration 0033): phone (VN mobile, stored as 84…), the events wanted, consent
  (`self` when the person agreed in OGC; otherwise how staff got it: paper, Zalo, in person,
  phone — as in ADR-050), `age16_by` (the staff member who confirmed a learner is 16+), opt-out.
  Phones are masked for everyone but their owner, and kept out of idempotency records and audit.
- `notify_outbox`: the API queues a message in the same transaction as the change; a unique
  `(principal, dedupe)` key makes each reminder once (letters: at most one per learner per day).
  Template data are short strings; the text of a letter never leaves OGC.
- The **notify worker** (`dist/notifyWorker.mjs`, systemd timer every 5 minutes) runs with the
  IIOS env — the Zalo app secret stays there (ADR-059) — and the owner DB role. It queues the
  daily due reminders per organization, then sends 06:00–22:00 through the relay in Viet Nam;
  retries after 10 min, 1 h, 6 h, then marks failed; drops messages older than 3 days.
- OA tokens and template ids live in a root-only file `/etc/ogc/zalo-oa.json`; Zalo replaces the
  refresh token on each refresh, so the file is rewritten atomically. `dry_run` sends nothing.
- Both tables enable RLS for `ogc_app` but do not force it, so the worker (owner role) can list
  organizations and the queue; it reads each organization's own tables with `app.org_id` set.

## Consequences
- Cost per message is paid from the OGC ZBS account; schools are not billed for it yet.
- Templates need Zalo's approval before anything is sent.
- Later: the Mini App could take the phone from Zalo (with permission) instead of typing it.
