# ManageBac probe (read-only)

`probe.mjs` reads a school's ManageBac (API v2p3) and reports whether the OGC K-12 model fits it:
programmes and grades, years and terms, the calendar (rotation cycle, holidays), year groups
(= OGC homerooms) and advisors, classes, a sample of class timetables (days, periods, rooms),
attendance categories, attendance on one day, and the totals of students / teachers / parents /
memberships.

- **GET only.** The client refuses any other method or any path outside `/v2p3/`.
- **No personal data in the output.** Counts, field names and school-level facts only (programme,
  grade and year names, term dates, holiday dates, attendance category labels). Never a person's
  name, e-mail or id.
- **The token never touches the command line, a file or the chat.**

## 1. Make a read-only token for OGC
In ManageBac: Settings → Develop: API Manager → New token, name it `OGC probe`, then
**Toggle: Read-only** and save. Do not reuse EduOS's token (it can write). Revoke it after the probe
if you like.

## 2. Run (VM2 or any machine with Node 18+)
```bash
git -C /opt/ogc/src fetch -q origin main && git -C /opt/ogc/src show origin/main:ops/managebac/probe.mjs > /tmp/mb-probe.mjs
read -rsp "ManageBac token: " MB_TOKEN; echo; export MB_TOKEN; MB_OUT=$HOME/mb-probe.json node /tmp/mb-probe.mjs; unset MB_TOKEN
```
Options: `MB_HOST` (default `api.managebac.com`; others: `api.managebac.cn`, `api.us.managebac.com`,
`api.managebac.us`), `MB_SAMPLE` (classes whose timetable is read, default 20), `MB_DATE`
(a school day for the attendance sample, default the last weekday).

The summary on screen ends with a table **MB → OGC**: ✓ fits, △ a gap to decide. The full report is
`$HOME/mb-probe.json` (mode 0600).
