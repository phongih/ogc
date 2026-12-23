/**
 * K12-1 (owner 23/12, OGC-ADR-084): the school model of the K-12 package, learnt from EduOS.
 * A school picks its programmes (IB PYP / MYP / DP, GDPT 2018 primary / lower / upper secondary,
 * Cambridge, or its own); each programme has grades, school years with terms, and subjects.
 * A student is enrolled in a programme for a year at one grade — two programmes at once is two
 * enrolments. Homeroom classes (6A1, with a form teacher) and per-student advisors (homeroom,
 * CAS, PP) both exist. Subject classes are OGC classes linked to a year, a subject and a grade.
 */
import type { EduPackage } from "./packages.js";

/** How many learners a school may have, by package (owner 23/12: a K-12 pilot school 400). */
export const LEARNER_CAP: Record<EduPackage, number> = { language_school: 15, k12: 400 };
export function learnerCapFor(packages: readonly EduPackage[]): number {
  return Math.max(
    ...(packages.length ? packages : (["language_school"] as EduPackage[])).map(
      (p) => LEARNER_CAP[p],
    ),
  );
}

export type ProgrammePreset =
  | "ib_pyp"
  | "ib_myp"
  | "ib_dp"
  | "gdpt_primary"
  | "gdpt_lower"
  | "gdpt_upper"
  | "cambridge"
  | "other";
export const PROGRAMME_PRESETS: ProgrammePreset[] = [
  "ib_pyp",
  "ib_myp",
  "ib_dp",
  "gdpt_primary",
  "gdpt_lower",
  "gdpt_upper",
  "cambridge",
  "other",
];

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** The default name and grades of each preset (the school may rename and add grades). */
export const PRESET_INFO: Record<
  ProgrammePreset,
  { name: string; grades: { number: number; label: string }[] }
> = {
  ib_pyp: {
    name: "IB PYP",
    grades: [
      { number: 0, label: "KG" },
      ...range(1, 5).map((n) => ({ number: n, label: `Grade ${n}` })),
    ],
  },
  ib_myp: {
    name: "IB MYP",
    grades: range(6, 10).map((n) => ({ number: n, label: `MYP ${n - 5} (Grade ${n})` })),
  },
  ib_dp: {
    name: "IB DP",
    grades: range(11, 12).map((n) => ({ number: n, label: `DP ${n - 10} (Grade ${n})` })),
  },
  gdpt_primary: {
    name: "Tiểu học (GDPT 2018)",
    grades: range(1, 5).map((n) => ({ number: n, label: `Lớp ${n}` })),
  },
  gdpt_lower: {
    name: "THCS (GDPT 2018)",
    grades: range(6, 9).map((n) => ({ number: n, label: `Lớp ${n}` })),
  },
  gdpt_upper: {
    name: "THPT (GDPT 2018)",
    grades: range(10, 12).map((n) => ({ number: n, label: `Lớp ${n}` })),
  },
  cambridge: {
    name: "Cambridge",
    grades: range(1, 13).map((n) => ({ number: n, label: `Year ${n}` })),
  },
  other: { name: "", grades: [] },
};

/**
 * The subjects of the GDPT 2018 programme (Thông tư 32/2018/TT-BGDĐT, with later amendments) by
 * level, preloaded so a Vietnamese school starts from the official list. The school can rename,
 * hide and add subjects — the list is a starting point, not a ruling on the current law.
 */
export interface SubjectSeed {
  name: string;
  group: string;
  grades: number[];
}
export const GDPT2018_SUBJECTS: Record<
  "gdpt_primary" | "gdpt_lower" | "gdpt_upper",
  SubjectSeed[]
> = {
  gdpt_primary: [
    { name: "Tiếng Việt", group: "Bắt buộc", grades: range(1, 5) },
    { name: "Toán", group: "Bắt buộc", grades: range(1, 5) },
    { name: "Đạo đức", group: "Bắt buộc", grades: range(1, 5) },
    { name: "Ngoại ngữ 1", group: "Bắt buộc", grades: range(3, 5) },
    { name: "Tự nhiên và Xã hội", group: "Bắt buộc", grades: range(1, 3) },
    { name: "Lịch sử và Địa lí", group: "Bắt buộc", grades: range(4, 5) },
    { name: "Khoa học", group: "Bắt buộc", grades: range(4, 5) },
    { name: "Tin học và Công nghệ", group: "Bắt buộc", grades: range(3, 5) },
    { name: "Giáo dục thể chất", group: "Bắt buộc", grades: range(1, 5) },
    { name: "Âm nhạc", group: "Nghệ thuật", grades: range(1, 5) },
    { name: "Mĩ thuật", group: "Nghệ thuật", grades: range(1, 5) },
    { name: "Hoạt động trải nghiệm", group: "Hoạt động giáo dục", grades: range(1, 5) },
  ],
  gdpt_lower: [
    { name: "Ngữ văn", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Toán", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Ngoại ngữ 1", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Giáo dục công dân", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Lịch sử và Địa lí", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Khoa học tự nhiên", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Công nghệ", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Tin học", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Giáo dục thể chất", group: "Bắt buộc", grades: range(6, 9) },
    { name: "Âm nhạc", group: "Nghệ thuật", grades: range(6, 9) },
    { name: "Mĩ thuật", group: "Nghệ thuật", grades: range(6, 9) },
    {
      name: "Hoạt động trải nghiệm, hướng nghiệp",
      group: "Hoạt động giáo dục",
      grades: range(6, 9),
    },
    { name: "Nội dung giáo dục của địa phương", group: "Hoạt động giáo dục", grades: range(6, 9) },
  ],
  gdpt_upper: [
    { name: "Ngữ văn", group: "Bắt buộc", grades: range(10, 12) },
    { name: "Toán", group: "Bắt buộc", grades: range(10, 12) },
    { name: "Ngoại ngữ 1", group: "Bắt buộc", grades: range(10, 12) },
    { name: "Lịch sử", group: "Bắt buộc", grades: range(10, 12) },
    { name: "Giáo dục thể chất", group: "Bắt buộc", grades: range(10, 12) },
    { name: "Giáo dục quốc phòng và an ninh", group: "Bắt buộc", grades: range(10, 12) },
    {
      name: "Hoạt động trải nghiệm, hướng nghiệp",
      group: "Hoạt động giáo dục",
      grades: range(10, 12),
    },
    {
      name: "Nội dung giáo dục của địa phương",
      group: "Hoạt động giáo dục",
      grades: range(10, 12),
    },
    { name: "Địa lí", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Giáo dục kinh tế và pháp luật", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Vật lí", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Hoá học", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Sinh học", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Công nghệ", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Tin học", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Âm nhạc", group: "Lựa chọn", grades: range(10, 12) },
    { name: "Mĩ thuật", group: "Lựa chọn", grades: range(10, 12) },
  ],
};

export type StudentStatus = "active" | "graduated" | "left";
export type AdvisorRole = "homeroom" | "cas" | "pp" | "advisor";
export const ADVISOR_ROLES: AdvisorRole[] = ["homeroom", "cas", "pp", "advisor"];
export type ClassTeacherRole = "co_teacher" | "observer" | "student_teacher";
export const CLASS_TEACHER_ROLES: ClassTeacherRole[] = [
  "co_teacher",
  "observer",
  "student_teacher",
];

export interface SchoolGrade {
  id: string;
  number: number;
  label: string;
}
export interface SchoolTerm {
  id: string;
  label: string;
  startsOn: string;
  endsOn: string;
}
export interface SchoolYear {
  id: string;
  programmeId: string;
  label: string;
  startsOn: string;
  endsOn: string;
  current: boolean;
  terms: SchoolTerm[];
  students: number;
  promotedTo: string | null;
}
export interface SchoolSubject {
  id: string;
  programmeId: string;
  name: string;
  group: string;
  grades: number[];
  source: "school" | "gdpt2018";
  active: boolean;
}
export interface SchoolProgramme {
  id: string;
  preset: ProgrammePreset;
  name: string;
  grades: SchoolGrade[];
}
/** GET /v1/school — the school's structure (staff and teachers of a K-12 school). */
export interface SchoolOverview {
  programmes: SchoolProgramme[];
  years: SchoolYear[];
  subjects: SchoolSubject[];
  teachers: { id: string; name: string }[];
  learnerCap: number;
  learners: number;
  canManage: boolean;
}

export interface YearStudent {
  learnerId: string;
  name: string;
  gradeId: string;
  status: StudentStatus;
  homeroomId: string | null;
  advisors: { role: AdvisorRole; teacherId: string }[];
  /** the other programmes this student follows in a current year */
  alsoIn: string[];
}
export interface YearHomeroom {
  id: string;
  gradeId: string;
  name: string;
  teacherId: string | null;
  members: number;
}
export interface YearClass {
  classId: string;
  name: string;
  subjectId: string;
  gradeId: string | null;
  teacherId: string | null;
  teachers: { teacherId: string; role: ClassTeacherRole }[];
  learners: number;
}
/** GET /v1/school/years/:id — one programme year: its students, homerooms and subject classes. */
export interface SchoolYearDetail {
  year: SchoolYear;
  programme: SchoolProgramme;
  students: YearStudent[];
  homerooms: YearHomeroom[];
  classes: YearClass[];
  /** learners of the school not enrolled in this year (to add) */
  available: { learnerId: string; name: string }[];
  /** OGC classes not linked to any K-12 year yet (to link as subject classes) */
  unlinkedClasses: { classId: string; name: string }[];
  canManage: boolean;
}

export interface PromotionLine {
  learnerId: string;
  name: string;
  from: string; // grade label
  to: string | null; // grade label in the new year; null = graduates
  action: "moves" | "stays" | "graduates" | "already";
}
export interface PromotionPlan {
  fromYear: string;
  toYear: string;
  lines: PromotionLine[];
  moved: number;
  kept: number;
  graduated: number;
}

export type SchoolResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; reason: string };
