# OGC-ADR-084 — the K-12 school model (K12-1)

Status: accepted (owner, 2026-12-23).

## Context
PK-0 (ADR-083) made K-12 a package. K12-1 adds the school's structure, learnt from EduOS (the
owner's IB Continuum school, data from ManageBac) — its code was read, never its data. The
mapping is in the Project doc "OGC_K12_doi_chieu_EduOS". Owner decisions of 23/12: both homeroom
classes and per-student advisors; a student may follow two programmes at once; school photos
allowed for staff only (later step, own parent consent); a K-12 pilot school up to 400 learners.

## Decision
- Only a school with the `k12` package has the School pages and `/v1/school…` (404 otherwise).
  Staff and teachers read the structure; only staff read a year's students; staff whose access
  policy holds the new action `school:manage` change it. Every change is audited.
- Migration 0047, all tenant tables under row-level security:
  - `k12_programme` (presets IB PYP/MYP/DP, GDPT 2018 primary / lower / upper secondary,
    Cambridge, own) with `k12_grade`; GDPT programmes start with the subjects of Thông tư
    32/2018 (as amended) in `k12_subject`, which the school renames, hides and extends — a
    starting list, not a ruling on the current law;
  - `k12_year` per programme with `k12_term`; one current year per programme;
  - `k12_student` (active / graduated / left, joined on) and `k12_enrolment` (student × year at a
    grade) — two programmes are two enrolments in two years;
  - `k12_homeroom` (6A1, a form teacher) with `k12_homeroom_member` (one per student and year,
    same grade), and `k12_advisor` (homeroom, CAS, PP, advisor) per student and year;
  - `k12_class` links an existing OGC class to a year, a subject and a grade;
    `k12_class_teacher` adds co-teachers, observers, student teachers (the main teacher stays
    `class.teacher_id`);
  - `k12_promotion`: the year-end run, once per year — a preview first; each student moves up a
    grade, the chosen ones stay, the last grade graduates; the new year becomes current.
    Homerooms and advisors are set again each year.
- The learner cap follows the package: 15 for Language School (ADR-046), 400 for K-12. The
  directory worker reads the school's own `org_package` row (new select policy for the school)
  and the roster import plans with the same cap.
- No photo is stored. A staff-only school photo is a later step with its own parent consent
  (separate from ADR-050) and a lawyer-reviewed text; the Language School keeps "no photos of
  children".
- Next: K12-2 timetable by period and attendance by period/day; K12-3 gradebook and report
  cards; K12-4 contact book, conduct, fees by year; ManageBac sync (ext ids) when a school runs.
