# OGC-ADR-046 — Pilot production on VM 2 with one center

Status: proposed (owner decision 2026-12-11; this ADR records it, it does not open anything by itself)
Date: 2026-12-11
Relates to: ADR-040 §6 (gates before any real data), ADR-045 (IIOS console / A2b), OGC-DEPLOY-002

## Context

ADR-040 §6 lists what real learner or staff data on VM 2 needs: the 33.S independent review, the
legal review (Track C, including audit retention and guardian consent), real IIOS (or an owner
decision), and the held items G2-C, D-14, R-06 / R-16, 009B. On 2026-12-11 the owner decided to
move OGC to a **pilot with one real center**, on **VM 2 itself** (no separate staging), and to
**not wait for the internal gates**. Real sign-in (A2b) / real IIOS is in progress outside this repo.

Since 2026-01-01 Vietnam's Personal Data Protection Law (91/2025/QH15) and Decree 356/2025/NĐ-CP
(which replaced Decree 13/2023) apply to any processing of real personal data, including learners
who are minors.

## Decision

1. **Owner waiver, recorded.** For the pilot, the internal review gates 33.S, G2-C, R-06 / R-16 and
   009B are waived by the owner. D-14 (guardian self-verification) is replaced for the pilot by a
   manual rule: the center's staff verify each guardian in person before linking them. The waiver
   is limited to **one center** (named in the owner's records, chosen 2026-12-11; not named in
   this public repository), a capped number of learners, and the pilot period below.
2. **Floor that is not waived** — the pilot does not take real data until all of these hold:
   - **F1 Real sign-in.** `OGC_DEV_LOGIN` off and `NODE_ENV=production` (the API already refuses
     dev login in production). Without A2b nobody can sign in, so A2b is the critical path.
   - **F2 No synthetic data in the pilot database.** Seed personas, orgs NOVA / LUMEN and seeded
     leads / classes are removed (or a fresh database is created) before the first real record.
   - **F3 Legal minimum** (owner + counsel, outside the repo): privacy notice and guardian consent
     for minors; the personal-data processing impact assessment under Law 91/2025 and Decree
     356/2025; a data-processing agreement with the center (who is controller / processor).
   - **F4 Secrets.** Every database role and IIOS client secret is rotated before go-live
     (the staging values were exposed in a support chat on 2026-12-11).
   - **F5 Backups + restore drill** on the production database (ops/backup already runs nightly
     with 30-day retention; one restore drill against the pilot data before go-live).
   - **F6 Exposure.** nginx default server returns 444 (no API by bare IP); TLS certificate names
     `app.ogc.eduos.vn`; UI labels drop "STAGING / synthetic / mock".
3. **Environment.** VM 2 becomes the pilot environment. A rehearsal environment is still needed
   for deploys: OGC-DEPLOY-002 v2 must be dry-run (`OGC_VM2_NO_SERVICES=1` on a temp root) and
   a staging copy can be recreated later on a second VM.
4. **Pilot bounds.** One center, at most N learners (owner sets N), 8 weeks, then a go / no-go
   review that decides whether to run the deferred gates before any second center.

## Consequences

- The README "NON-PRODUCTION" boundary and ADR-040 §6 are superseded **for this pilot only** once
  this ADR is accepted; they still apply to any other center or environment.
- Work order (each a PR): this ADR → production profile (env-driven labels, F6, synthetic-data
  guard for F2) → A2b real sign-in → cut-over runbook (OGC-DEPLOY-003) → go-live checklist sign-off.
- Risk accepted by the owner: the waived reviews may find issues after real data exists.

## Non-claims

This ADR does not make OGC secure or compliant, and it is not legal advice. F3 is decided by the
owner with counsel; the repository only records it.
