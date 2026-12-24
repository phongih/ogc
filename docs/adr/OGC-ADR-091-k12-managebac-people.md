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

## Next
MB-2b: class timetables (one ManageBac call per class, run in chunks) into the timetable of each
year. MB-3 after the data processing agreement: students, parents, advisors per student.
