# OGC-ADR-070: Roster import

- Status: accepted (owner, 22/12/2026), step R-2
- Context: a new school (a trial or the pilot) keeps its learners in a spreadsheet; adding up to 15
  learners one by one, class by class, on the Classes page is slow.

## Decision
- "Import a roster" on the Classes page: an .xlsx or .csv file, or rows pasted from Google Sheets.
  The file is read in the browser and never uploaded; nothing is stored but the changes queued.
- Columns by header, Vietnamese or English, any order: Học viên, Lớp (required); Email học viên,
  Phụ huynh, Email phụ huynh, Giáo viên (optional). Without a header, that order.
- A preview first, with no side effect: each row is a new or existing learner (matched by e-mail,
  else by a single name match), a new or existing class, a parent to invite; or skipped (no name,
  no class, bad e-mail, an e-mail of another member, a repeated row, already in the class, over
  the 15-learner cap).
- On confirm, the changes go on the existing directory queue (OGC-ADR-049) in dependency order —
  classes, learners, enrolments, parents (one per e-mail, with all their children) — and the worker
  applies them in that order with all its checks (cap, e-mails, roles). No new endpoint.
- Not automatic: guardian verification (D-14, a staff member who is not the parent) and parent
  consent (ADR-050). The import ends with that to-do list.

## Consequences
- A parent whose e-mail is already a member is not linked by the import (shown as "link by hand").
