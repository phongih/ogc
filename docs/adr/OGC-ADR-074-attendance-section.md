# OGC-ADR-074: The Attendance section

- Status: accepted (owner, 23/12/2026), step AT-1
- Context: attendance could only be marked one session at a time, from the schedule. There was no
  place to see what is left to mark, the rates, a learner's month, or to export. Families saw
  nothing.

## Decision (the owner's choices)
- **Who:** teachers (their classes and the sessions they cover), staff and admins (the centers
  whose schedule they manage, as on the dashboard), and learners and parents (their own record).
- **Staff may now mark attendance** for sessions of their centers, for example reception when a
  teacher cannot. The class teacher and the substitute keep their rights, and their access
  policies still apply. Every save is audited with who marked it.
- **`/attendance`** (staff and teachers):
  - tiles: sessions to mark, attendance rate, absences, sessions marked;
  - "To mark": today's sessions and the sessions of the last 30 days not yet marked, each marked
    in place, with "Everyone present";
  - "Rates": a period (last 7 days, last 30 days, this month); a center filter for staff; rates by
    class; learners lowest first, with absences in a row;
  - "Learner history": one learner's month;
  - an Excel export of a month, one sheet per class (P / M / V), built in the browser.
- **`/my-attendance`** (learners and parents): the month, session by session, and the counts.
- **Absences are shown in the app:** parents and learners see the absences of the last 14 days on
  `/my-attendance` and on the parent's home (Make-ups). There is no push message; Zalo can carry
  this later through the OA reminders (Z-1).
- **API** (read-only):
  - `GET /v1/attendance/overview?from&to&center`;
  - `GET /v1/attendance/learners/:id?month=`;
  - `GET /v1/me/attendance`.
  Marking stays `PUT /v1/sessions/:id/attendance`. No migration.
- Rates count regular sessions only, as the class summary does. Make-up sessions appear in a
  learner's month.
