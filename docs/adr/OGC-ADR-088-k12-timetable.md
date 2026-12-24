# OGC-ADR-088 — K-12 timetable by period, holidays, sessions for the year (K12-2a)

Status: accepted (owner, 2026-12-24).

## Context
K12-1 gave a K-12 school its programmes, years, subject classes and homerooms. The owner's school
(IB Continuum, ManageBac) keeps one holiday calendar for the year and a timetable per programme
(PYP / MYP / DP), sometimes a rotation of days. The owner chose (24/12):
- bell schedule per programme;
- timetable placed by hand on a grid with clash warnings, AND imported from Excel; ManageBac later;
- holidays set on the year's calendar, then the timetable generated for the whole year;
- attendance by period on subject classes AND daily on homerooms (the latter is K12-2b).

## Decision
- `k12_period` (mig 0051): the periods and breaks of a programme's day, Viet Nam time.
- `k12_holiday`: days off of a school year; the page adds one holiday to several years at once.
- `k12_timetable`: one or more per year with dates that do not overlap; cycle `weekly` (ISO
  weekdays taught) or `rotation` (Day 1…N, advancing only on the chosen weekdays that are not
  holidays). `k12_slot` places a subject class of the year in (day, period), optional room.
- Clashes in a (day, period): a teacher (main or co-teacher; observers do not count), a room
  (the slot's or the class's) or shared students. Placing refuses with the list unless the staff
  member insists; the timetable always lists them.
- Import: rows Class | Day | Period | Room from .xlsx / .csv / a paste replace the slots, all or
  nothing; every unmatched row is reported.
- Generate: every school day from today to the end becomes one OGC `session` per slot (title =
  subject · period, the period's length in `session.duration_min`, the slot's room in
  `session.room_override`), recorded in `k12_session`. Attendance by period, Teaching Mode,
  excuses, make-ups and the family schedule therefore work unchanged. Regenerating deletes the
  future generated sessions nobody used (no mark, excuse, make-up, live lesson, reschedule) and
  creates them again; used ones stay.
- Deleting a session: `ogc_app` was never allowed to. It now may, but a trigger refuses any
  session that was not generated from a timetable; foreign keys still protect used ones.
- A year of sessions is large: the org-wide operations views (staff schedule, make-ups, workforce)
  load generated sessions only up to 8 weeks ahead; the family schedule now reads only the
  learner's own classes.
- Staff with school:manage change; staff and teachers read; every change is audited.

## Next
K12-2b: homeroom daily attendance. Later: ManageBac sync of the timetable and calendar; clashes
across programmes sharing teachers (different bell schedules).
