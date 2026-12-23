# OGC-ADR-085 — more programmes, enrichment programmes and the standards catalogue (K12-1b)

Status: accepted (owner, 2026-12-23).

## Context
After K12-1 (ADR-084) the owner asked for IGCSE, California / Common Core and MOET schools, the
Vietnamese integrated schools (Toán, Khoa học, Tiếng Anh — e.g. Đề án 5695 in HCMC), and for
"matrices" across programmes. A matrix (coverage, crosswalk, vertical alignment, mastery,
test blueprint) is a view over standards and the links between them, so the catalogue comes first.
EduOS (the owner's IB school) already transcribed the MOET lower-secondary requirements and
reviews MOET ↔ IB alignments with two people; OGC follows that, simpler.

## Decision
- New programme presets: US / California (K–12; subjects by the state's content standards areas,
  Common Core for ELA and maths, NGSS for science), Cambridge Primary / Lower Secondary / IGCSE /
  AS & A Level, and the integrated programme (Toán, Khoa học, Tiếng Anh). Subject names only;
  the school renames, hides and adds. The old "Cambridge (all stages)" stays valid.
- A programme is `core` or `enrichment` (students opt in; some subjects; extra periods). The
  integrated preset is enrichment. An enrichment subject may extend a core subject
  (`core_subject_id`); the integrated subjects are linked to the school's GDPT subjects by name.
- `k12_standard` (mig 0048): code, short description, topic, grade, framework (moet2018, us_ca,
  cambridge, ib, school) per subject. The MOET "yêu cầu cần đạt" of grades 6–9 (12 subjects, 2,463
  items, from the programme document of Thông tư 32/2018 as amended, transcribed in EduOS with
  their codes) load into a GDPT lower-secondary subject; codes already there are kept. For
  Cambridge and IB the school keeps codes and short descriptions in its own words, never the
  syllabus text.
- `k12_standard_link`: equivalent / partial / broader / narrower. Teachers and staff with
  school:manage propose; ANOTHER staff member with school:manage approves or rejects (a rejection
  needs a note). The database refuses a decision by the proposer. All audited.
- Next (K12-1c): link Course Studio lessons and questions to standards; coverage and crosswalk
  matrices. Then partner teachers from a center (enrichment taught by a language center) and
  external certificates (Cambridge, Edexcel), fees per programme (K12-4).
