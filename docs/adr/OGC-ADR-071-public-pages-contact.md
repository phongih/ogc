# OGC-ADR-071: Public pages and enquiry contact

- Status: accepted (owner, 22/12/2026), step PB-1
- Context: the public pages (courses of a school, a course, the school's profile, the referral
  landing /join) were plain English pages from staging, and the enquiry forms took no contact
  ("synthetic data only") — so a center could not call anyone back.

## Decision (owner's choices)
- **Collect a phone (or Zalo) number with consent** on the course enquiry and on /join.
  - The visitor ticks a consent naming the school and the purpose: to contact them about the
    course; only admissions staff see it; deleted after 12 months unless the learner enrols.
  - Stored on the lead (migration 0034: `contact_name`, `contact_phone` as 84…, `contact_consent`
    = `enquiry-v1`, `contact_consent_at`, `contact_purge_at`); a database check refuses a phone
    without consent. The API refuses a phone without `consent: true`.
  - Admissions staff see it on the lead (call / Zalo links). Past its date it is hidden at once
    and cleared by the next public enquiry or staff admissions write of that organization.
  - The learner's name still refuses digits, e-mails and links; contact goes in its own fields.
- **All four public pages restyled** in the app's style (hero framed by the school's colour, course
  cards with covers, toned sections) and **Vietnamese by default** with the EN switch.
- Course covers are public: an Unsplash cover is hotlinked with credit; a school image is served by
  `GET /v1/public/showcase/:slug/courses/:ref/cover`, only for a course on show.
- /join names the school; when the school has no catalog course to pick, it says to call the center.

## Consequences
- The consent text is versioned (`enquiry-v1`); a new text needs a new version value.
- The demo app keeps its synthetic join form without contact.
