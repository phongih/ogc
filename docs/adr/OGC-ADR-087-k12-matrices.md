# OGC-ADR-087 — lessons and questions linked to standards; coverage and crosswalk matrices (K12-1c)

Status: accepted (owner, 2026-12-24).

## Context
K12-1b (ADR-085) gave each subject a standards catalogue (MOET "yêu cầu cần đạt" loaded, codes of
Common Core / Cambridge / IB added by the school) and reviewed links between standards. The owner
wants matrices on top: what the courses teach against the programme, and how two programmes
(MOET ↔ IB / Cambridge / integrated) correspond.

## Decision
- `k12_content_standard` (mig 0050): a Course Studio lesson, or one question / task block of it
  (quiz, practice, speaking, matching, ordering, mission, reflection, vocabulary), linked to a
  standard — by the ids the course content already carries. Courses, drafts and the immutable
  published versions are not changed; links follow new versions while the ids stay. Staff with
  school:manage and the teacher who owns the course link and unlink; audited.
- Content shown: the latest published version, or the draft before the first publication. A link
  whose lesson or block no longer exists is ignored by the matrices.
- Coverage matrix (`/v1/school/matrix/coverage`): a subject's active standards by grade — lessons
  and questions per standard, the courses; "not taught" and "3 lessons or more" counted.
- Crosswalk matrix (`/v1/school/matrix/crosswalk`): two subjects — only APPROVED links (another
  staff member decided, ADR-085), read from either side (broader ↔ narrower swapped), as a
  grade × grade count and per standard; the share of each side with a counterpart.
- Staff and teachers of a K-12 school read; learners and parents never.

## Next
Mastery matrix (learner × standard) and report conversion with the gradebook (K12-3); test
blueprint (question × standard × level) when assessments come.
