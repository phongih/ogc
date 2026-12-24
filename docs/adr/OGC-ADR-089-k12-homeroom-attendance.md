# OGC-ADR-089 — daily homeroom attendance (K12-2b)

Status: accepted (owner, 2026-12-24: "both" — period attendance on subject classes and daily
attendance on homerooms).

## Decision
- `k12_homeroom_attendance` (mig 0052): one mark per student of a homeroom per day — present,
  late, absent, excused (absent with the school's leave) — with an optional note (≤ 200 chars).
- Who marks: the form teacher of the homeroom, up to 7 days back; staff any homeroom, any day of
  the school year up to today. Never a future day; only students of the homeroom (removed members
  left out). Audited as `attendance:mark`, step `homeroom`.
- The day page shows, beside the daily mark, each student's lessons that day by period of the
  programme, with the subject teacher's mark (sessions generated from the timetable, ADR-088) and
  an accepted request to be excused; "everyone else present" marks the rest present (excused when
  a request was accepted). A month page shows one letter per student and day and the counts.
- Who reads: staff (all homerooms of the current years) and the form teacher (their own). The
  family sees, on its attendance page, the homeroom's daily marks of the last 30 days that were
  not "present" — never the note. Learners and parents never read the school routes.

## Next
Notifying parents of a daily absence (Zalo, like class reports) once the OA template exists.
