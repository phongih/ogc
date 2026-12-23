# OGC-ADR-077 — Teaching Mode (TM-1)

Status: accepted (owner, 2026-12-23)

## Context
Teachers teach in the room with a projector. Course Studio is for writing lessons; teaching
needs a different surface: big slides for the class, and the teacher's phone as the remote.

## Decision
- A **live class** (`live_class`, mig 0039) is one open teaching run per class (unique while
  `ended_at is null`). Its whole shared state (lesson, slide, reveal, blank, timer, picked
  name, cheer) is a small jsonb with a `version`.
- The projector (`/live/:id/screen`) and the remote (`/live/:id/remote`) follow the state by
  long poll: `GET /v1/live/:id/pulse?after=n` waits up to 25 s and wakes when a write bumps the
  version. No websocket: it works through the current reverse proxy, and one API process is
  enough for ≤15 learners per class. If the API is scaled out, a waiter on another process
  simply returns at its 25 s timeout and catches up.
- Who may run it: the class teacher, today's substitute, and staff with `schedule:manage` on
  the center. Learners and guardians get 403.
- Slides come from the class's linked Course Studio course (latest published version); one
  slide per block, vocab/practice items one per slide.
- **Stars** (`live_star`, 1–5 points, roster-checked) are evidence for XP through a new reward
  kind `class_star` (default 5 XP per star). XP stays derived from evidence (ADR on rewards).
- Attendance in class reuses the attendance mark sheet on today's session.
- Ending saves notes (≤2000) and where the lesson stopped; the next start of the same course
  resumes there.

## Later (TM-2)
Whiteboard/annotation, PDF/PowerPoint upload, homework from Teaching Mode, quick per-learner comments.
