# OGC-ADR-091 — ManageBac, read-only: step 2a, teachers, classes and homerooms (K12-MB-2a)

Status: accepted (owner, 2026-12-24: "tiếp MB-2").

## Decision
- The org admin runs it (the directory queue is theirs): preview, then import. ManageBac is read
  with the stored read-only token (ADR-090); only teachers, classes, year groups and their advisors
  are read — never students, parents or memberships.
- Classes: those of the imported years (their start/end term is an imported term, an AP class's
  term `ap:<id>`) whose subject was imported (MB-1). Others are counted: no subject, other years,
  subject not imported.
- Teachers needed by those classes and by the year groups' homeroom advisors:
  - already linked → kept; an OGC teacher with the same sign-in e-mail → linked;
  - the e-mail belongs to an OGC admin / staff member → not made a teacher, reported by name;
  - otherwise invited through the directory queue (`add_person`, role teacher). An invite only
    allows sign-in with that e-mail (invite-first, SI-1); no e-mail is sent. ManageBac's own
    `@managebac.com` accounts are left out.
- New classes are queued (`add_class`) on the chosen campus with the teacher shown on reports;
  ids come back from IIOS at once and are kept in `k12_ext` (mig 0055: ogc_id text; kinds teacher,
  class, homeroom), so a second run never queues them twice.
- A later run, once the worker created them, attaches each class to its year, subject and grade
  (`k12_class`), adds the other teachers as co-teachers, and queues `set_class_teacher` when a
  class still has none.
- Year groups become homerooms of the programme's current year and the matching grade, with the
  first homeroom advisor who is an OGC teacher as form teacher (filled in later if not yet).
- Audited (`managebac-people`); the last run is kept for the page.

## Amendment (24/12, first SNA run): subject ids and year groups
On SNA every PYP class (66) was left out: their subject ids were not in the per-programme subject
lists imported in MB-1. A class whose subject id has no link now takes ManageBac's school subject
list (`/v2p3/school/subjects`) for its name and is matched to the OGC subject of that name in the
class's programme (an AP course of hs → AP); the link is kept. Subjects still unmatched are listed by
name. Year groups left out are listed with the reason (no programme, no current year, no grade), and
a grade is also matched by its label.

## Amendment (25/12, second SNA run): grades, missing subjects
- ManageBac's `grade_number` is the grade plus one (Grade 1 = 2, Grade 10 = 11, DP 1 = 12, DP 2 = 13;
  seen in EduOS's data of the same school). The first import put homerooms and classes one grade
  too high and left the top grades out. The OGC grade is now `grade_number − 1` (else the label);
  a later import moves attached classes and homerooms to the right grade (mig 0056 lets the app
  change a homeroom's grade; homerooms have no member before MB-3).
- A class whose ManageBac subject the structure import did not bring (SNA's 66 PYP "Homeroom"
  classes) gets that subject made in its programme (`source = 'managebac'`), so it is imported.

## Next
MB-2b: class timetables (one ManageBac call per class, run in chunks) into the timetable of each
year. MB-3 after the data processing agreement: students, parents, advisors per student.
