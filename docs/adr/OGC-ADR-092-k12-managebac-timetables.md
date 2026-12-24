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

## Amendment (owner 25/12): numbering, pasted times, years made by hand
- ManageBac's API numbers periods from 1; a programme set to "start period count from 0" (SNA's
  MYP and DP) shows them one lower on screen. The import reads `timetable.period_offset` from the
  class attendance of the day (EduOS does the same; default 0 for the PYP, -1 for the others), so an
  OGC period "Tiết 0 (Homeroom)", "Tiết 1"… matches what the school sees in ManageBac.
- ManageBac's API gives no bell times. The Bell schedule takes a pasted list (name, start, end per
  line; Break / Lunch / Nghỉ / Ra chơi make a break); a period keeps its id when its name stays.
- The structure import can follow ManageBac for years made by hand before the sync: a matched year
  takes ManageBac's dates (when no other year of the programme is in the way) and its terms that
  ManageBac does not have are removed (nothing references terms yet). Opt-in, shown in the preview.
