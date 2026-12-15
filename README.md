# OGC v2

**Status (2026-12-15): pilot production on VM 2** (`app.ogc.eduos.vn`) for one center, with real
users since 2026-12-12 — see OGC-ADR-046 (pilot), OGC-ADR-047 (Google sign-in, guardian consent)
and OGC-ADR-048 (paperwork gates retired). Deploys: `docs/ops/OGC-DEPLOY-002-vm2-platform.md`.

## Working rules (OGC-ADR-048)
- Every change goes through a branch + PR and must pass CI before merge. No deploy from CI; live
  promotion is owner-run (`ops/release/README.md`, AUTH-017).
- An ADR is written when a decision is worth recording, not as a precondition for a change.
- The former review gates (G2-C, 33.S, R-06 / R-16, 009B) and the "NON-PRODUCTION" boundary are
  retired by the owner. Older ADRs keep their non-claims as a record of what was true then.
- What still holds, because it protects the live data, is in code and tested: production refuses
  dev login and the synthetic seed; IIOS production mode requires the kernel and Google sign-in;
  guardian links follow D-14 (verified by another person); a learner signs in only after a
  guardian's consent; the pilot directory is capped at 15 learners (ADR-046).
- Real people's data (the pilot directory, consent texts with names, dumps, env files) never goes
  into this repository.

## Layout
- `packages/contracts` — typed API contracts (zod + TS). Independent of any implementation.
- `packages/mock-authz` — authorization stub used by the public demo surfaces (not by the Platform, which resolves through IIOS).
- `apps/web` — Vite + React + TS + Tailwind. Public Learning site + authenticated workspace.

## Commands
```
pnpm install
pnpm dev          # local dev server (container localhost only)
pnpm typecheck
pnpm lint
pnpm test
pnpm build        # static build, not deployed
```

## Slice-1 scope
Public Landing → Mock Login → Organization → Brand → Center → Center Detail, on synthetic fixtures via mock adapters. Database disabled.
