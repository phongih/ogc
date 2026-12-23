# OGC-ADR-079 — Free study straight after the enquiry (PB-4)

Status: accepted (owner, 2026-12-23).

## Decision
- A visitor who enquires about a course shown as **Free** starts learning at once, with **no
  account**. The enquiry form is still required: the center gets its Admissions lead first.
- The enquiry answers with a random **study pass** (24 bytes). Only its SHA-256 is stored
  (`study_pass`, mig 0043), tied to the lead and the course, valid 180 days. The browser keeps the
  pass in localStorage and sends it in the `x-study-pass` header (never in the URL).
- `GET /v1/public/showcase/:slug/courses/:ref/learn` returns the latest published version of that
  one course while it is still shown and still free; anything else is 404.
- Progress (answers, quiz and practice scores) stays in that browser. No XP, no learner record, no
  personal data beyond the enquiry itself, and the pilot's learner limit is not used.
- The lesson screens are My Learning's, over a browser-only player adapter.

## Not now
Turning a free-study visitor into a learner account that keeps the progress; free study for
Trial courses.
