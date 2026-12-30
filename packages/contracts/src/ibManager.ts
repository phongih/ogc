/**
 * IB-1 (owner 30/12): IB Manager — students' advisors by programme, after ManageBac's "Assigning
 * students to advisors" (help centre): DP homeroom, CAS, EE, TOK; MYP homeroom, Community
 * Engagement (Service as Action), Personal Project (the final MYP year), Community Project (MYP
 * 3–4); PYP homeroom, Exhibition mentor (the final PYP year).
 */
import type { AdvisorRole } from "./school.js";

export const ADVISOR_LABEL: Record<AdvisorRole, string> = {
  homeroom: "Homeroom advisor",
  cas: "CAS advisor",
  ee: "Extended Essay supervisor",
  tok: "TOK teacher",
  ce: "Community Engagement advisor",
  pp: "Personal Project supervisor",
  cp: "Community Project supervisor",
  exhibition: "Exhibition mentor",
  advisor: "Advisor",
};
export const ADVISOR_SHORT: Record<AdvisorRole, string> = {
  homeroom: "Homeroom",
  cas: "CAS",
  ee: "EE",
  tok: "TOK",
  ce: "Community Engagement",
  pp: "Personal Project",
  cp: "Community Project",
  exhibition: "Exhibition",
  advisor: "Advisor",
};

/**
 * The advisor roles of a programme; with the grade's place in the programme (1 = first, of
 * `count`), only the roles that grade uses: PP in the last MYP year, CP in the two years before,
 * the Exhibition in the last PYP year.
 */
export function ibRolesFor(preset: string, place?: number, count?: number): AdvisorRole[] {
  const last = place !== undefined && count !== undefined ? place === count : true;
  const cpYears =
    place !== undefined && count !== undefined ? place >= count - 2 && place < count : true;
  if (preset === "ib_dp") return ["homeroom", "cas", "ee", "tok"];
  if (preset === "ib_myp")
    return [
      "homeroom",
      "ce",
      ...(cpYears ? (["cp"] as const) : []),
      ...(last ? (["pp"] as const) : []),
    ];
  if (preset === "ib_pyp") return ["homeroom", ...(last ? (["exhibition"] as const) : [])];
  return ["homeroom"];
}

export interface IbManagerStudent {
  learnerId: string;
  name: string;
  studentNo: string | null;
  gradeId: string | null;
  grade: string | null;
  homeroom: string | null;
  /** the roles this student's grade uses */
  roles: AdvisorRole[];
  advisors: Partial<
    Record<AdvisorRole, { teacherId: string; name: string; source: "ogc" | "managebac" }>
  >;
}
export interface IbManagerView {
  programmes: { id: string; name: string; preset: string; yearId: string; year: string }[];
  programmeId: string | null;
  yearId: string | null;
  grades: { id: string; label: string }[];
  roles: AdvisorRole[];
  students: IbManagerStudent[];
  teachers: { id: string; name: string }[];
  /** per role: students who need one, and who have one */
  coverage: { role: AdvisorRole; students: number; assigned: number }[];
  /** per advisor and role: how many students */
  load: { teacherId: string; name: string; role: AdvisorRole; students: number }[];
  canEdit: boolean;
}
export interface IbAssignResult {
  changed: number;
  skipped: { learnerId: string; reason: string }[];
}
