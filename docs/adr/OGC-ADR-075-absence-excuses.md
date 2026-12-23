# OGC-ADR-075: Requests to be excused from a session

- Status: accepted (owner, 23/12/2026), step EX-1
- Context: families could not tell the center ahead that a child will miss a session. Absences
  reached Make-ups only once the teacher had marked them.

## Decision (the owner's choices)
- **Asking:** a parent (for a linked child) or a learner (for themselves) asks on
  `/my-attendance`, with a short reason (≤ 300 characters).
  - Only regular sessions, and only **before the session starts**.
  - One live request per learner and session. It can be withdrawn before the session starts.
- **Deciding:** staff of the class's center, the class teacher or the session's substitute
  **confirm** it (accept or decline, with an optional note), once. They do this on the
  "Excuse requests" tab of `/attendance`, and the session cards show how many requests wait.
- **Make-ups:** an accepted request puts the unit in the Make-ups queue **at once**, before the
  session, so staff can arrange it early. The card reads "Will miss … · Excused".
  - If the learner comes after all and is marked present or late, the item goes away.
  - Withdrawing the request also removes it.
- **Marking:** the teacher still marks the session. An excused learner starts as absent with an
  "Excused" badge.
- **Rates:** an absence with an accepted request is shown as **"Excused absence"**, apart from
  other absences:
  - it is not in the attendance rate (rate = present and late ÷ marked minus excused);
  - it neither counts in nor breaks absences in a row, including for the Engine's rule.
- **Storage:** migration 0038 adds `absence_excuse` (RLS; one live request per learner and
  session by a partial unique index). Every write is audited and idempotent.
- **API:**
  - `POST /v1/me/excuses` and `POST /v1/me/excuses/:id/withdraw`;
  - `GET /v1/excuses` and `POST /v1/excuses/:id/decide`;
  - `/v1/me/attendance` adds the upcoming sessions and the family's requests;
  - the overview adds the requests that wait for the caller.
