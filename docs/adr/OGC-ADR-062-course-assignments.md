# OGC-ADR-062: Courses given to single learners, with a due date

- Status: accepted (owner, 21/12/2026), step C-4 of the Course Studio upgrade
- Context: OGC opened a course to learners only through their class (the class teacher proposes,
  staff link). The owner wants a published course given to one or a few learners, with a due date,
  and progress on the course's own page.

## Decision

1. `course_assignment` (migration 0028): learner, course, optional due date (a center date), who
   gave it and when; revoking keeps the row. One active assignment per learner and course.
2. **Who gives it** (owner: staff and teachers): staff to learners of their `courses:link` centers,
   a teacher to the learners of their own classes. Only courses with a published version. The
   person who gave it, or staff, changes the date or takes it back.
3. **Learners** take it in My Learning exactly like a class course (same version pinning, same
   lesson rules); a class course given too keeps its class and gains the date.
4. **Due date** (owner: shown, overdue, reminded): learners and guardians see it; the course page
   marks "overdue" (center date passed, not finished); from 3 days before, learners (home and
   My courses) and guardians (new "My child's courses" page) see a reminder card. Learners and
   guardians have no notification bell yet, so the reminder is on their pages; a Zalo message
   through the Official Account is the natural next channel.
5. **The course page** shows everyone who has the course in the caller's scope — through a class
   or given directly — with status, lessons done, due date and last activity.
