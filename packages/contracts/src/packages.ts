/**
 * PK-0 (owner 23/12, OGC-ADR-083): OGC as education packages. A school has one or more; the
 * package decides which sections it sees and the words the app uses (a K-12 school has
 * "students", a language school "learners"). A school with none set has the Language School one.
 */
export type EduPackage = "language_school" | "k12";
export const EDU_PACKAGES: EduPackage[] = ["language_school", "k12"];
export const DEFAULT_PACKAGES: EduPackage[] = ["language_school"];
export const PACKAGE_INFO: Record<EduPackage, { name: string; blurb: string }> = {
  language_school: {
    name: "Language School",
    blurb: "Courses and classes all year, enrolment any time, tuition per course, Teaching mode.",
  },
  k12: {
    name: "K-12 School",
    blurb: "School years and terms, grades and homerooms, subjects, report cards (coming step by step).",
  },
};
export function isEduPackage(x: unknown): x is EduPackage {
  return typeof x === "string" && (EDU_PACKAGES as string[]).includes(x);
}
export interface MyPackages {
  packages: EduPackage[];
  /** K12-MB-3a: the school's own learner limit set by OGC (none = the package's) */
  maxLearners?: number | null;
}
