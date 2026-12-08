import { z } from "zod";
import type { IiosGrantedContext } from "./iiosContext.js";
import { Id } from "./common.js";
import { Skill, skillMap } from "./profile.js";
import { ALL_SKILLS } from "./mastery.js";

/*
 * LEARNER INTELLIGENCE — Evidence Quality & Mastery Confidence (LI-2).
 *
 * Confidence is SEPARATE from mastery level (profile.ts). Mastery estimates "how good";
 * confidence estimates "how strongly the evidence supports that estimate". A high mastery
 * resting only on a placement seed is low-confidence. Fully additive: no existing LI-1
 * type is modified. NON-PRODUCTION deterministic — no psychometrics, no certification.
 */

// How an assessed activity produces its score. Objective (quiz/exercise) is more reliable
// than subjective (speaking) in this synthetic model. Derived from ActivityKind.
export const AssessmentType = z.enum(["objective", "subjective"]);
export type AssessmentType = z.infer<typeof AssessmentType>;

export const ConfidenceBand = z.enum(["low", "medium", "high"]);
export type ConfidenceBand = z.infer<typeof ConfidenceBand>;

// The four evidence-quality dimensions, each 0..100. Deterministic, explainable.
//  validity        — share of considered evidence that passed validation
//  coverage        — share of the skill's assessable surface actually evidenced
//  recency         — how recent the skill's newest evidence is (vs the learner's newest)
//  typeReliability — average reliability of the evidence's assessment types
export const EvidenceQuality = z.object({
  validity: z.number().min(0).max(100),
  coverage: z.number().min(0).max(100),
  recency: z.number().min(0).max(100),
  typeReliability: z.number().min(0).max(100),
});
export type EvidenceQuality = z.infer<typeof EvidenceQuality>;

export const SkillConfidence = z.object({
  level: z.number().min(0).max(100), // weighted blend of the four dimensions
  band: ConfidenceBand,
  evidenceCount: z.number().int().nonnegative(),
  quality: EvidenceQuality,
});
export type SkillConfidence = z.infer<typeof SkillConfidence>;

export const MasteryConfidence = z.object({
  learnerId: Id,
  orgId: Id,
  skills: skillMap(SkillConfidence), // total map over the current taxonomy
});
export type MasteryConfidence = z.infer<typeof MasteryConfidence>;

/*
 * Normalized evidence for the confidence engine — DISTINCT from SkillEvidence (profile.ts),
 * which feeds the mastery engine. Carries the assessment type and a validity flag so the
 * quality dimensions can be computed. Additive: SkillEvidence is unchanged.
 */
export const QualityEvidence = z.object({
  attemptId: z.string().min(1),
  skill: Skill,
  assessmentType: AssessmentType,
  valid: z.boolean(),
  at: z.string(),
});
export type QualityEvidence = z.infer<typeof QualityEvidence>;

// Self-scoped read of a learner's own mastery confidence. Fail-closed → null.
export interface MasteryConfidencePort {
  getConfidence(viewer: IiosGrantedContext): Promise<MasteryConfidence | null>;
}

/*
 * LI-2 — Pure confidence engine (moved here from the demo so the Platform API and the demo
 * share ONE implementation; owner 04/12). No React, no I/O, no RNG, no wall-clock.
 *
 * Confidence is computed SEPARATELY from mastery level: it blends four deterministic
 * evidence-quality dimensions (each 0..100) into a single 0..100 confidence per skill:
 *   validity        — share of considered evidence that is valid
 *   coverage        — valid evidence count / the skill's assessable surface (capped 1)
 *   recency         — how recent the skill's newest evidence is (ranked across the learner)
 *   typeReliability — mean reliability of the evidence's assessment types
 */
const TYPE_WEIGHT: Record<AssessmentType, number> = { objective: 1.0, subjective: 0.6 };
const CONFIDENCE_W = { validity: 0.2, coverage: 0.4, recency: 0.2, type: 0.2 } as const;

export function bandFor(level: number): ConfidenceBand {
  return level < 34 ? "low" : level < 67 ? "medium" : "high";
}

// Timestamps sorted newest-first.
function descByAt(ats: readonly string[]): string[] {
  return [...ats].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

// Recency rank by distinct timestamp: newest = 100, each older step −15, floored at 40.
function recencyRanks(validAts: readonly string[]): Map<string, number> {
  const uniq = [...new Set(descByAt(validAts))];
  const m = new Map<string, number>();
  uniq.forEach((at, i) => m.set(at, Math.max(40, 100 - 15 * i)));
  return m;
}

export function computeConfidence(
  evidence: readonly QualityEvidence[],
  assessable: Record<Skill, number>,
): Record<Skill, SkillConfidence> {
  const validAll = evidence.filter((e) => e.valid);
  const rank = recencyRanks(validAll.map((e) => e.at));

  const out = {} as Record<Skill, SkillConfidence>;
  for (const skill of ALL_SKILLS) {
    const raw = evidence.filter((e) => e.skill === skill);
    const valid = raw.filter((e) => e.valid);

    const validity = raw.length > 0 ? Math.round((100 * valid.length) / raw.length) : 0;

    const denom = assessable[skill] ?? 0;
    const coverage =
      denom > 0
        ? Math.round(100 * Math.min(1, valid.length / denom))
        : valid.length > 0
          ? 100
          : 0;

    const typeReliability =
      valid.length > 0
        ? Math.round(
            (100 * valid.reduce((s, e) => s + TYPE_WEIGHT[e.assessmentType], 0)) / valid.length,
          )
        : 0;

    let recency = 0;
    if (valid.length > 0) {
      const newest = descByAt(valid.map((e) => e.at))[0];
      recency = rank.get(newest) ?? 0;
    }

    const level = Math.round(
      CONFIDENCE_W.validity * validity +
        CONFIDENCE_W.coverage * coverage +
        CONFIDENCE_W.recency * recency +
        CONFIDENCE_W.type * typeReliability,
    );
    out[skill] = {
      level,
      band: bandFor(level),
      evidenceCount: valid.length,
      quality: { validity, coverage, recency, typeReliability },
    };
  }
  return out;
}
