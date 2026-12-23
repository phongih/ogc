# OGC-ADR-080 — The public page in two modes: Kids and Adult (PB-5)

Status: accepted (owner, 2026-12-23).

## Decision
- `/showcase/:org` opens on a welcome screen with two doors, "For my child" and "For me". The
  choice is kept in the visitor's browser and can be switched at the top.
- Kids mode: bright, the mascot (Ogi) greets; the child's age (4–6, 7–9, 10–12, 13–15) picks the
  levels to rank for; a 5-item picture-word mini game (emoji, read aloud by the browser's voice);
  a section for parents (path, progress in the parent app, child safety, parents fill the form).
- Adult mode: calm and professional; "Start a free course now" leads to a free course (PB-4); a
  10-item level check (A1–B2) ranks courses for the suggested level; goal chips rank by need.
- A course shows in Kids mode when its showcase tags "Young learners", otherwise in Adult mode; a
  school with no tag shows all its courses in both.
- Nothing a visitor chooses or answers is sent anywhere. No new API.
