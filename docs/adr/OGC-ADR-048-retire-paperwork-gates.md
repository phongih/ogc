# OGC-ADR-048 — Retire the paperwork gates

Status: accepted (owner decision 2026-12-15)
Relates to: ADR-039…047 (their non-claims), ADR-046 (pilot), README

## Context

OGC has run as a pilot in production on VM 2 since 2026-12-12 (ADR-046, OGC-DEPLOY-003). The
repository still described itself as NON-PRODUCTION and listed review gates (G2-C, 33.S,
R-06 / R-16, 009B, D-14 as a "design gap") as preconditions for real data. That text no longer
matched reality and slowed work down. The owner asked to remove the paperwork and process rules,
and to keep the merge process (branch + PR + CI), the code guards that protect the live data,
and the owner-run deploy rule (AUTH-017).

## Decision

1. **Retired:** the "NON-PRODUCTION" boundary in the README and the held review gates G2-C, 33.S,
   R-06 / R-16 and 009B as preconditions for any work or data. They are no longer tracked.
2. **ADRs are optional:** written when a decision is worth recording, not before every change.
3. **History is not rewritten:** ADR-039…047 keep their non-claims as a record of what was true
   when they were written; this ADR supersedes them where they say a gate is still HELD.
4. **Kept (not paperwork):**
   - branch + PR + CI before merge; no deploy from CI; deploys are owner-run (AUTH-017);
   - the code guards (ADR-046 F1/F2, ADR-047): dev login and seed refused in production, IIOS
     production mode, D-14 at the person level, guardian consent before a learner signs in,
     ≤ 15 learners in the pilot directory, the kernel admission guard and RLS;
   - real personal data never enters the repository.

## Consequences

- New work does not cite or wait for the retired gates.
- Changing a kept guard is an ordinary PR, but it changes how the live data is protected, so the
  PR says so in its description.
