/*
 * K12-4c (owner 29/12): awards of a K-12 school.
 *  - Titles at the end of a term or the year (e.g. "Principal's List", "Học sinh xuất sắc"): the
 *    school defines each title and its rule (term-grade average, lowest grade, conduct); OGC
 *    suggests the learners who meet it, a teacher or coordinator nominates, the programme's
 *    coordinator (or the academic manager, an administrator) approves — not the nominator.
 *  - Achievements: awards and certificates won (school, city, national, international), shared
 *    with the family on choice.
 *  - House points: learners belong to a house; teachers give points with a reason; the board
 *    shows each house's total for the school year (houses, never learners, are compared).
 * Guardians see approved titles, shared achievements, their child's house and points.
 */
import type { ConductRating } from "./conduct.js";

export interface AwardType {
  id: string;
  programmeId: string | null;
  programme: string | null;
  name: string;
  scope: "term" | "year";
  /** the rule OGC suggests by (each optional): term grades' average and lowest; conduct */
  minAverage: number | null;
  minEach: number | null;
  minConduct: ConductRating | null;
  description: string;
  active: boolean;
}
export interface AwardRow {
  id: string;
  typeId: string;
  typeName: string;
  learnerId: string;
  learnerName: string;
  period: string;
  state: "nominated" | "approved" | "rejected";
  note: string | null;
  nominatedBy: string;
  mine: boolean;
  /** the caller may approve it (a coordinator, not the nominator) */
  canDecide: boolean;
}
export const ACHIEVEMENT_LEVELS = ["school", "city", "national", "international"] as const;
export type AchievementLevel = (typeof ACHIEVEMENT_LEVELS)[number];
export interface Achievement {
  id: string;
  learnerId: string;
  title: string;
  level: AchievementLevel;
  onDate: string;
  issuer: string | null;
  body: string | null;
  shared: boolean;
  authorName: string;
  mine: boolean;
}
export interface House {
  id: string;
  name: string;
  color: string;
  active: boolean;
  /** this school year's total */
  points: number;
  members: number;
}
export interface AwardsOverview {
  types: AwardType[];
  canManage: boolean;
  /** nominations waiting for the caller (or all, for an approver), then recent decisions */
  awards: AwardRow[];
  houses: House[];
  /** programmes and their current terms, for titles */
  programmes: {
    id: string;
    name: string;
    yearId: string;
    terms: { id: string; label: string }[];
  }[];
}
export interface AwardSuggestion {
  learnerId: string;
  name: string;
  average: number | null;
  lowest: number | null;
  conduct: ConductRating | null;
}
export interface LearnerAwardsView {
  learner: { id: string; name: string };
  family: boolean;
  canWrite: boolean;
  awards: AwardRow[];
  achievements: Achievement[];
  house: { id: string; name: string; color: string } | null;
  points: { total: number; recent: { points: number; reason: string; at: string; by: string }[] };
}
