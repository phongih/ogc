# OGC-ADR-081 — More screens follow a live lesson (TM-3)

Status: accepted (owner, 2026-12-23). Builds on ADR-077 / ADR-078.

## Decision
- Any screen opens `/display` with no sign-in. It asks the API for a 6-digit code (kept in the
  API process for 15 minutes, rate-limited per address) and shows it big.
- The teacher (or staff allowed to run the class) enters the code on the remote, picks a role and
  an optional name. The screen then collects, once, a key `<org>.<display>.<secret>`; only its
  SHA-256 is stored (`live_display`, mig 0044). The key shows that one live lesson.
- Roles: **slides** (what the projector shows), **board** (stars of the lesson, timer, picked name),
  **answers** (join QR, then the class's answers). Several screens may share a role.
- A screen only reads. Quiz keys of an open question stay hidden until the results, as on the
  learners' devices; the lesson content is the projector's, learners' names included — the remote
  says to pair only screens the teacher trusts.
- A screen stops when the lesson ends (it shows the goodbye, then a new code) or when the teacher
  removes it from the remote.

## Not now
A screen paired to a class for every lesson; changing a screen's role after pairing.
