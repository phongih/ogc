# OGC-ADR-045 — IIOS Console (operator surface toward real IIOS)

Status: accepted (slice IIOS-A1 landed)
Date: 2026-12-11
Relates to: OGC-DEC-027 (IIOS decides, OGC consumes), ADR-040 (API process), OGC-ADR-039 (access policy option C), OGC-AUTH-027 (granted context)

## Context

The Platform API is already IIOS-agnostic: every secured request resolves its grant at IIOS
(`IIOS_URL`) fail-closed, and `OGC_DEV_LOGIN` gates the synthetic persona picker (refused under
`NODE_ENV=production`). Today `IIOS_URL` points at the mock (`services/iios-mock`); the real kernel
lives in `ops/iios`. Nothing in the running app made the **mock-vs-kernel** state visible, and there
was no operator home for IIOS. That observability is the precondition for moving OGC toward real
operation, and the backbone the owner's three asks hang off: real sign-in, an IIOS admin console,
and the org-admin operational surface.

Governance is unchanged by this ADR. Running on the real kernel **with real learners** (minors
included) stays behind the HELD gates (D-14 / consent, 33.S, G2-C, 009B). This slice is synthetic,
read-only, and decides nothing.

## Decision

Add an admin-only, read-only **IIOS Console**.

- API: `ApiDeps.iiosBackend: "mock" | "kernel"` (observability only; set from `IIOS_BACKEND` in
  `main.ts`, default `mock`). New secured route `GET /v1/iios/status` returns, for an org admin,
  the bound backend, the dev-login flag, `resolve: "ok"` (reaching the handler means IIOS already
  resolved the grant), and the caller's resolved context. Non-admin → 403. No tenant data touched.
- Web: `/iios` page (org-admin nav link) showing a backend badge (mock amber / kernel green),
  dev-login state, the resolved context, and a link into the existing Access page. Read-only.

`iiosBackend` never changes how a request is decided — IIOS always decides. It only lets an operator
see which IIOS is answering, before and during the eventual mock→kernel cutover.

## Slices

- **IIOS-A1 (this):** console v0 — backend/health/identity, read-only. ✅
- **IIOS-A2:** real sign-in — replace the synthetic persona picker with IIOS-issued identity
  (kernel-backed), `OGC_DEV_LOGIN=0`. Survey the mock↔kernel resolve/admin surface first.
- **IIOS-A3:** access-policy / principal administration against the real kernel (extend the
  existing policy-admin relay), still synthetic until the gates clear.
- **Org-admin OGC:** consolidate the center-operations surface (learner/teacher/class/enrol/billing)
  for the org admin — largely existing pages, re-homed.

Go-live with real learner data is the owner's decision with the 33.S reviewers, not an engineering
step in these slices.
