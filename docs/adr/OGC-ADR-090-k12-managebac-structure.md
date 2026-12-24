# OGC-ADR-090 — ManageBac, read-only: step 1, the structure (K12-MB-1)

Status: accepted (owner, 2026-12-24).

## Context
The probe (ops/managebac/probe.mjs, #242–#244) read SNA's ManageBac v2p3 with a read-only token:
programmes diploma / myp / ibpyp and ps / ms / hs, years per programme (grouped by programme code),
4 terms a year, a Monday–Friday calendar without rotation and 11–12 holiday runs, 15 year groups,
311 classes, timetables by day × period × room, 1,155 students. The OGC K-12 model fits.
Owner (24/12): ps / ms / hs are the MOET subjects that do not appear on the IB report card; sync in
three steps (structure → teachers, classes, timetables → students and parents); keep the 400 cap;
a data processing agreement modelled on the Massachusetts student data privacy agreement before
step 3.

## Decision
- The org admin stores a READ-ONLY ManageBac token per school (`k12_mb_connection`, mig 0053),
  sealed with OGC_SECRETS_KEY (AAD `managebac:<org>`), tested first; a token with any write
  permission is refused. It is never returned. Hosts: the four public ManageBac regions.
- Staff with school:manage preview, then import, the structure of the current and coming years:
  - programmes are matched to the school's OGC programmes by preset (ibpyp → IB PYP, myp → IB MYP,
    diploma → IB DP, ps / ms / hs → GDPT 2018 primary / lower / upper secondary), never created;
  - years by ManageBac id, else an OGC year of the programme whose dates overlap, else created
    (current if it holds today and the programme has none);
  - terms by id, same dates or same name, else created inside the OGC year (outside: reported);
  - holidays = the calendar's school weekdays without a school date, added once (a calendar
    with no school date at all is "not set up", not a year of holidays);
  - subjects by id, else by name in the programme, else created (`source = 'managebac'`, the
    ManageBac subject group as group).
- `k12_ext` keeps the ManageBac id of every matched or created row: importing again adds only what is
  new. Nothing in OGC is deleted or renamed. One transaction, audited (`managebac-structure`).
- Only GETs under /v2p3/, paced, 429 back-off. No person is read in this step.

## Amendment (owner 24/12): AP is a programme
SNA teaches AP courses (College Board) to students who choose them as a second pathway, and AP may
grow. OGC gets a preset `us_ap` (mig 0054, grades 9–12, usual AP course titles). The AP courses
ManageBac lists under "hs" (a name with the word "AP") are imported into the school's AP programme,
with a year, terms and holidays copied from hs (ManageBac ids prefixed "ap:"); the other hs subjects
stay in GDPT 2018 upper secondary. ManageBac's old `cb_ap` programme also maps to `us_ap`.

## Next
MB-2: teachers (still invited first), classes as subject classes, timetables as slots (period
numbers → the bell schedule), year groups as homerooms with advisors. MB-3 after the agreement:
students and parents, with OGC's consent and second-person checks.
