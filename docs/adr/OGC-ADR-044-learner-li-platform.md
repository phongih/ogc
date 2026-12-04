# OGC-ADR-044 — Learner Intelligence Home on the Platform

**Status:** accepted (owner, 2026-12-04). Synthetic / staging only (app.ogc.eduos.vn).
**Context:** the rich learner experience (Today's mission, prerequisite journey, skill
mastery) exists today only in the retired demo SPA (`src/features/learner`), backed by the
in-memory mock adapters. The Platform (VM2) is the official product; its learner landing is
`/my-makeups`. We want the Learner Home — the OGC v2 "task architecture" (OGC-UX-026, one
clear next step) — on the Platform, powered by real Platform endpoints.

## Decision

Build the Learner Home on the Platform in thin, independently-shippable slices, reusing what
already exists rather than re-implementing it:

- **Contracts are the seam.** The learner-intelligence **ports** already live in
  `@ogc/contracts` (`LearnerPort`, `MasteryConfidencePort`, `LearningPathPort`,
  `LearnerNextActionPort`, gamification/mastery). The demo implements them with mocks; the
  Platform implements them with the API. Any compute we port becomes a **shared pure
  function in `@ogc/contracts`** (one copy of the logic — the pattern `students.ts` already
  uses for mastery via `seedProfile`/`updateMastery`).
- **The Platform already has the data + some compute.** `/v1/me/skills` (mastery from
  placement + class-course evidence), `/v1/me/class-courses` (enrolled + progress),
  `/v1/me/rewards` (gamification: streak, XP, level, badges). `engine.ts` already computes
  learner support signals from the same evidence. The Learner Home consumes these.

### Slices
- **L2-1 (this):** Learner Home page on the Platform (`/home`, learner landing) wired to the
  **existing** endpoints — mastery (plain-language bands), a "continue learning" hero,
  overall progress, streak/points, and the learner's courses. Frontend only; no new API, no
  new data. No placeholders for not-yet-built pieces.
- **L2-2:** `/v1/learner/confidence` + `/v1/learner/path` — port LI-2 (confidence bands) and
  LI-3 (prerequisite path) compute into `@ogc/contracts` as shared functions; render the
  mastery confidence cue and the Learn→Practice→Assess→Adapt journey timeline.
- **L2-3:** `/v1/learner/next-action` — port LI-4 / applied-recommendation compute; the
  hero becomes the real Today's mission, including an applied teacher recommendation.

Each slice: additive, behaviour-neutral where it can be, its own PR + full `vitest` + VM2
deploy via OGC-DEPLOY-002 (Block A to `BLOCK A DONE`, then the guarded Block B).

## Consequences
- The Learner Home ships with real data immediately (L2-1) and gains the mission/journey as
  their compute is ported — no throwaway placeholder UI.
- Ported LI compute lives once in `@ogc/contracts`, so the demo and the Platform cannot drift.
- Scope stays **synthetic learners only**; the real-data / children's-data gates (G2-C, 33.S,
  D-14, 009B) are untouched and remain HELD. The Learner Home reads only the learner's own
  synthetic profile (self-scoped; `role === "learner"`, by `principalId`).

## Non-goals
Real learner data, real psychometrics, guardian LI home (guardian keeps `/my-makeups` for
now), and writing to `authz.*` — all out of scope.
