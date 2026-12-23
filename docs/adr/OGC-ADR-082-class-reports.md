# OGC-ADR-082 — Lesson reports from the live class (TR-1)

Status: accepted (owner, 2026-12-23).

## Decision
- Nothing new is stored: a learner's report of a live lesson is read from what the lesson already
  wrote — the session's attendance mark, the stars given (`live_star`), the answers
  (`live_answer`: answered, scored, right) and the lesson reached.
- Who sees it: the family (`/v1/me/class-reports`: a learner, a parent for their children); the
  class teacher, today's substitute and staff of the center (`/v1/learners/:id/class-reports`).
  Shown on My attendance, the parent's home, the learner's home and in a learner's month for staff.
- When a lesson ends, each learner's report is queued for Zalo (Z-1) under a new event
  `class_report` (mig 0045) — for contacts who choose it; new contacts get it by default, contacts
  on record keep their current choice. An absent learner gets none (absences have their own path).
  The teacher's notes are never sent.
- The Zalo template is the fifth in ops/zalo-oa/README.md; until it is registered the worker skips
  the message ("no template").
