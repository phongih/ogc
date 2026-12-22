# OGC-ADR-069: Teacher home

- Status: accepted (owner, 22/12/2026), step T-1
- Context: after the center dashboard (ADR-068), the teacher's Teaching page was the last plain
  list page; the owner asked for it in the same style.

## Decision
- The Teaching page keeps its jobs (notifications, sessions to mark, reviews, my classes) and
  gains, in the dashboard's style (stat tiles, tone cards): today's sessions and the next 7 days
  (the teacher's own or as substitute, each with a link to take attendance), attendance of the
  teacher's classes over 7/14/30 days, learners to watch (2+ absences in 30 days, or a course given
  that is overdue and not finished), and class cards with learners, attendance and linked course.
- One read-only endpoint `GET /v1/teaching/overview`, teachers only, scoped to the classes they
  teach (`class.teacher_id`) and sessions they hold or cover. No tuition or admissions.

## Consequences
- Pending review counts are those of learners in the teacher's classes; the review cards below
  still show their own queues.
