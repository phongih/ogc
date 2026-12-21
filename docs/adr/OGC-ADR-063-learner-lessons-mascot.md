# OGC-ADR-063: The learner's lessons — steps, a mascot, covers

- Status: accepted (owner, 21/12/2026), step C-5
- Context: the learner's pages were plain lists. The owner's other product (EduOS, "Learning
  World") shows young learners one step at a time, with each school's own mascot.

## Decision

1. **My courses**: a card per course — its cover, chips (class / given, due date), progress, the
   lessons as stepping stones (✓ done, the next one glowing) and one button (Let's go / Continue
   / Review again).
2. **A lesson** opens **one step at a time**: a heading starts a step (a heading alone joins what
   follows); a lesson with no headings goes block by block. Dots show the steps; Back / Next move;
   "Complete lesson" is on the last step. "See the whole page" shows everything (remembered on the
   device; the end-to-end journeys use it). Rules are unchanged: answers are checked by the API
   on completion as before.
3. **A mascot** cheers the learner on in a speech bubble (start, while answering, last step,
   finished). It is the **school's own** — a name and a picture from the school's library, set on
   the Brand page by staff with `brand:manage` (`school_mascot`, migration 0029) — or **Ogi**, an
   owl drawn for OGC. Learners may hide it.
4. Course covers (ADR-061) reach the learner (`MyClassCourse.cover`).
