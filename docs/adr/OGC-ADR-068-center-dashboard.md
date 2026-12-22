# OGC-ADR-068: Center dashboard

- Status: accepted (owner, 22/12/2026), step D-1
- Context: staff landed on the Schedule; what needs attention (attendance not taken, make-ups to
  arrange, overdue tuition, leads, overdue courses) was spread over many pages.

## Decision (owner's choices)
- A dashboard for **staff** (teachers keep Teaching), and staff now land on it (`/dashboard`).
- The **whole organization, with a filter by center**.
- Blocks: **today** (sessions, attendance taken, make-ups to arrange, substitutes), **attendance**
  (7/14/30-day trend, lowest classes), **admissions & tuition** (open leads by stage, new and
  enrolled this month, collected this month, outstanding, overdue, due within 7 days),
  **learning** (courses given overdue or due soon and not finished, courses waiting for review,
  letters this week and unread), plus class fill and learners by center or class.

## Design
- One read-only endpoint `GET /v1/dashboard?center=` computed from existing tables; no new data.
  Days are Viet Nam days. Attendance = present + late over attendance recorded.
- Access: staff role; an access policy (or an active center) narrows it to the centers whose
  schedule the caller manages (`schedule:manage`) — then it shows one of those centers, never the
  whole organization (`wholeOrg: false`).
- Every figure links to the page where staff act on it. The page refreshes every 5 minutes; the
  chosen center is remembered per browser.

## Consequences
- Class capacity comes from the room of the same name when set; otherwise bars are relative.
- E2E journeys that start on the Schedule now open it from the dashboard.
