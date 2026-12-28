/*
 * K12-4b (owner 28/12): conduct ("rèn luyện") of a K-12 school.
 *  - GDPT conduct rating (TT 22/2021): the homeroom teacher rates each learner Tốt / Khá / Đạt /
 *    Chưa đạt for a term and for the year, with a comment (GDPT programmes).
 *  - Behaviour records (pastoral): a positive note or a concern, by category, with a follow-up;
 *    a concern stays open until resolved. The family sees a record only when it is shared.
 *  - IB learner profile: a teacher recognises a learner for one of the ten attributes.
 * Learners do not see these pages; their guardians see the ratings and the shared records.
 */
export const CONDUCT_RATINGS = ["tot", "kha", "dat", "chua_dat"] as const;
export type ConductRating = (typeof CONDUCT_RATINGS)[number];
export const CONDUCT_LABEL: Record<ConductRating, string> = {
  tot: "Good (Tốt)",
  kha: "Fair (Khá)",
  dat: "Pass (Đạt)",
  chua_dat: "Not yet (Chưa đạt)",
};
export const BEHAVIOUR_CATEGORIES = [
  "Respect",
  "Responsibility",
  "Kindness",
  "Leadership",
  "Effort",
  "Punctuality",
  "Uniform",
  "Academic honesty",
  "Safety",
  "Other",
] as const;
export type BehaviourKind = "positive" | "concern" | "profile";
export interface BehaviourRecord {
  id: string;
  learnerId: string;
  learnerName: string;
  kind: BehaviourKind;
  /** a category, or (profile) a learner profile attribute */
  category: string;
  onDate: string;
  body: string;
  followUp: string | null;
  /** a concern: open until resolved */
  state: "open" | "resolved" | null;
  shared: boolean;
  authorName: string;
  mine: boolean;
  createdAt: string;
}
export interface ConductTermRating {
  term: string | null;
  termLabel: string;
  rating: ConductRating;
  comment: string | null;
}
export interface LearnerConductView {
  learner: { id: string; name: string; homeroom: string | null };
  family: boolean;
  canWrite: boolean;
  records: BehaviourRecord[];
  ratings: ConductTermRating[];
}
export interface ConductOverview {
  /** the school side: recent records the caller reaches, open concerns first */
  records: BehaviourRecord[];
  /** homerooms the caller rates (the homeroom teacher, the coordinator, administrators) */
  homerooms: { id: string; name: string; gdpt: boolean }[];
  /** the family side: the children */
  children: { id: string; name: string }[];
}
export interface ConductRatingsView {
  homeroom: { id: string; name: string };
  gdpt: boolean;
  terms: { id: string; label: string }[];
  /** the term rated (null: the year) */
  term: string | null;
  learners: { id: string; name: string; rating: ConductRating | null; comment: string | null }[];
}
