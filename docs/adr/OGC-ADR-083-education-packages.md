# OGC-ADR-083 — OGC as education packages (PK-0)

Status: accepted (owner, 2026-12-23).

## Context
OGC began as a platform for language schools. The owner also runs an IB Continuum school on
EduOS (data from ManageBac) and wants OGC to grow by packages: Language School now, K-12 next.

## Decision
- A school has one or more packages: `language_school`, `k12`. A school with none set has
  Language School, so every school today is unchanged.
- The packages are OGC's commercial record, kept in the OGC Platform organization
  (`org_package`, mig 0046: org_id = the platform, customer_org = the school), like
  `biz_customer`. A super admin sets them on the Platform page (audited); a school reads only its
  own (`GET /v1/me/packages`). The API caches a school's packages for a minute.
- The package decides the app's words: a school with K-12 only says "students" (học sinh) where
  a language school says "learners" (học viên). Sections are gated by package as K-12 modules land.
- K-12 is built step by step: K12-1 school years, grades, homerooms, subjects; K12-2 timetable by
  period; K12-3 report cards (primary and secondary, checked against the Ministry's current
  circulars with the school before building); K12-4 contact book, conduct, awards, fees by year.
  The IB Continuum school on EduOS is the reference; its code is read, never its data. A
  ManageBac link comes only when a school runs on OGC.
