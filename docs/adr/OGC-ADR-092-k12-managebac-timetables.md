# OGC-ADR-092 — ManageBac, read-only: step 2b, class timetables (K12-MB-2b)

Status: accepted (owner, 2026-12-24).

## Decision
- Staff with school:manage import the timetables of the classes attached in MB-2a, 40 classes a
  call (one ManageBac GET per class); the page runs the calls one after another with a progress bar.
- A class's slots are those of its ManageBac timetable block that overlaps its OGC year, enabled
  only, one per (day, period), the location as room.
- They go into a weekly timetable labelled "ManageBac" of the year (created over the year's
  dates, Monday–Friday, a Saturday / Sunday added when ManageBac uses it). A year that already has
  another timetable for those dates is left alone and reported (no double sessions). Each import
  replaces the class's slots there with ManageBac's.
- ManageBac period n → the OGC lesson period whose label ends with n ("Tiết 3", "Period 3", "P3").
  A programme with no bell schedule gets "Tiết 1…N" with placeholder times (45 minutes from 07:30)
  and the page says to correct them; numbers with no OGC period are reported and left out.
- No session is generated here: the school checks the bell times, then generates (ADR-088).
- Audited (`managebac-timetable`). No person is read.
