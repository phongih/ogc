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
export function learnerCapFor(packages: readonly EduPackage[], own?: number | null): number {
  if (own) return own;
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
  | "other"
  | "us_ca"
  | "cambridge_primary"
  | "cambridge_lower"
  | "cambridge_igcse"
  | "cambridge_alevel"
  | "integrated"
  | "us_ap";
export const PROGRAMME_PRESETS: ProgrammePreset[] = [
  "ib_pyp",
  "ib_myp",
  "ib_dp",
  "gdpt_primary",
  "gdpt_lower",
  "gdpt_upper",
  "cambridge",
  "other",
  "us_ca",
  "cambridge_primary",
  "cambridge_lower",
  "cambridge_igcse",
  "cambridge_alevel",
  "integrated",
  "us_ap",
];
/** K12-1b: the presets offered when adding a programme ("cambridge", all stages, stays valid for old rows). */
export const PRESET_PICKER: ProgrammePreset[] = [
  "gdpt_primary",
  "gdpt_lower",
  "gdpt_upper",
  "integrated",
  "ib_pyp",
  "ib_myp",
  "ib_dp",
  "cambridge_primary",
  "cambridge_lower",
  "cambridge_igcse",
  "cambridge_alevel",
  "us_ca",
  "us_ap",
  "other",
];
/** K12-1b: a core programme, or an enrichment one (students opt in; some subjects, extra periods). */
export type ProgrammeKind = "core" | "enrichment";
export const ENRICHMENT_PRESETS: ProgrammePreset[] = ["integrated"];
/** Which standards framework a programme's subjects use. */
export type StandardFramework = "moet2018" | "us_ca" | "cambridge" | "ib" | "school";
export function frameworkOf(preset: ProgrammePreset): StandardFramework {
  if (preset.startsWith("gdpt")) return "moet2018";
  if (preset.startsWith("ib_")) return "ib";
  if (preset.startsWith("cambridge")) return "cambridge";
  if (preset === "us_ca") return "us_ca";
  return "school";
}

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
  us_ca: {
    name: "US / California",
    grades: [
      { number: 0, label: "Kindergarten" },
      ...range(1, 12).map((n) => ({ number: n, label: `Grade ${n}` })),
    ],
  },
  cambridge_primary: {
    name: "Cambridge Primary",
    grades: range(1, 6).map((n) => ({ number: n, label: `Stage ${n}` })),
  },
  cambridge_lower: {
    name: "Cambridge Lower Secondary",
    grades: range(7, 9).map((n) => ({ number: n, label: `Stage ${n}` })),
  },
  cambridge_igcse: {
    name: "Cambridge IGCSE",
    grades: [
      { number: 10, label: "IGCSE year 1" },
      { number: 11, label: "IGCSE year 2" },
    ],
  },
  cambridge_alevel: {
    name: "Cambridge AS & A Level",
    grades: [
      { number: 12, label: "AS Level" },
      { number: 13, label: "A Level" },
    ],
  },
  us_ap: {
    name: "AP (College Board)",
    grades: range(9, 12).map((n) => ({ number: n, label: `Grade ${n}` })),
  },
  integrated: {
    name: "Tích hợp Toán, Khoa học, Tiếng Anh",
    grades: range(1, 12).map((n) => ({ number: n, label: `Lớp ${n}` })),
  },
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

const CAMBRIDGE_SCHOOL = (from: number, to: number): SubjectSeed[] =>
  [
    ["English", "Core"],
    ["English as a Second Language", "Core"],
    ["Mathematics", "Core"],
    ["Science", "Core"],
    ["Computing", "Other"],
    ["Digital Literacy", "Other"],
    ["Global Perspectives", "Other"],
    ["Art & Design", "Other"],
    ["Music", "Other"],
    ["Physical Education", "Other"],
    ["Wellbeing", "Other"],
  ].map(([name, group]) => ({ name: name!, group: group!, grades: range(from, to) }));
const each = (names: string[], group: string, grades: number[]): SubjectSeed[] =>
  names.map((name) => ({ name, group, grades }));

/**
 * K12-1b: the usual subjects of the other presets — subject names only (no syllabus text); the
 * school renames, hides and adds. California follows the state's content standards areas (Common
 * Core for English language arts and mathematics, NGSS for science).
 */
export const PRESET_SUBJECTS: Partial<Record<ProgrammePreset, SubjectSeed[]>> = {
  ...GDPT2018_SUBJECTS,
  // owner 24/12: SNA teaches some AP courses as a second pathway; course titles only
  us_ap: [
    ...each(
      ["AP English Language and Composition", "AP English Literature and Composition"],
      "English",
      range(9, 12),
    ),
    ...each(
      ["AP Calculus AB", "AP Calculus BC", "AP Statistics", "AP Computer Science A"],
      "Math and Computer Science",
      range(9, 12),
    ),
    ...each(
      ["AP Biology", "AP Chemistry", "AP Physics 1", "AP Environmental Science"],
      "Sciences",
      range(9, 12),
    ),
    ...each(
      ["AP Macroeconomics", "AP Microeconomics", "AP Psychology", "AP World History: Modern"],
      "History and Social Sciences",
      range(9, 12),
    ),
    ...each(["AP Seminar", "AP Research"], "AP Capstone", range(10, 12)),
  ],
  us_ca: [
    { name: "English Language Arts (Common Core)", group: "Core", grades: range(0, 12) },
    { name: "Mathematics (Common Core)", group: "Core", grades: range(0, 12) },
    { name: "Science (NGSS)", group: "Core", grades: range(0, 12) },
    { name: "History–Social Science", group: "Core", grades: range(0, 12) },
    { name: "English Language Development", group: "Core", grades: range(0, 12) },
    { name: "World Languages", group: "Other", grades: range(6, 12) },
    { name: "Visual and Performing Arts", group: "Other", grades: range(0, 12) },
    { name: "Physical Education", group: "Other", grades: range(0, 12) },
    { name: "Health Education", group: "Other", grades: range(0, 12) },
    { name: "Computer Science", group: "Other", grades: range(0, 12) },
  ],
  cambridge_primary: CAMBRIDGE_SCHOOL(1, 6),
  cambridge_lower: CAMBRIDGE_SCHOOL(7, 9),
  cambridge_igcse: [
    ...each(
      ["English – First Language", "English as a Second Language", "Mathematics"],
      "Core",
      [10, 11],
    ),
    ...each(
      ["Additional Mathematics", "Physics", "Chemistry", "Biology", "Combined Science"],
      "Sciences & maths",
      [10, 11],
    ),
    ...each(
      ["Computer Science", "Information and Communication Technology"],
      "Technology",
      [10, 11],
    ),
    ...each(
      [
        "Economics",
        "Business Studies",
        "Geography",
        "History",
        "Global Perspectives",
        "Art & Design",
      ],
      "Humanities & arts",
      [10, 11],
    ),
  ],
  cambridge_alevel: [
    ...each(
      ["Mathematics", "Further Mathematics", "Physics", "Chemistry", "Biology", "Computer Science"],
      "Sciences & maths",
      [12, 13],
    ),
    ...each(
      ["English Language", "Economics", "Business", "Psychology", "Geography", "History"],
      "Humanities",
      [12, 13],
    ),
  ],
  integrated: [
    { name: "Toán (tiếng Anh)", group: "Tích hợp", grades: range(1, 12) },
    { name: "Khoa học (tiếng Anh)", group: "Tích hợp", grades: range(1, 12) },
    { name: "Tiếng Anh tích hợp", group: "Tích hợp", grades: range(1, 12) },
  ],
  // IB: the subject areas / groups and the core of each programme (names only)
  ib_pyp: [
    ...each(
      [
        "Language",
        "Mathematics",
        "Science",
        "Social Studies",
        "Arts",
        "Personal, Social and Physical Education",
      ],
      "Subject areas",
      range(0, 5),
    ),
    {
      name: "Units of inquiry (transdisciplinary)",
      group: "Programme of inquiry",
      grades: range(0, 5),
    },
  ],
  ib_myp: [
    ...each(
      [
        "Language and Literature",
        "Language Acquisition",
        "Individuals and Societies",
        "Sciences",
        "Mathematics",
        "Arts",
        "Physical and Health Education",
        "Design",
      ],
      "Subject groups",
      range(6, 10),
    ),
    { name: "Community Project", group: "Core", grades: [8, 9] },
    { name: "Personal Project", group: "Core", grades: [10] },
  ],
  ib_dp: [
    ...each(
      [
        "Studies in Language and Literature",
        "Language Acquisition",
        "Individuals and Societies",
        "Sciences",
        "Mathematics",
        "The Arts",
      ],
      "Subject groups",
      [11, 12],
    ),
    ...each(
      ["Theory of Knowledge", "Extended Essay", "Creativity, Activity, Service"],
      "Core",
      [11, 12],
    ),
  ],
};

/**
 * The order subjects are shown in: the preset's own order (the programme document's), then the
 * school's own subjects by name in Vietnamese order (Đ after D, not after Z).
 */
export function subjectOrder<T extends { name: string; group: string }>(
  preset: ProgrammePreset,
  list: T[],
): T[] {
  const seeds = PRESET_SUBJECTS[preset] ?? [];
  const at = (x: T) => {
    const i = seeds.findIndex((s) => s.name === x.name);
    return i < 0 ? seeds.length : i;
  };
  return [...list].sort((a, b) => at(a) - at(b) || a.name.localeCompare(b.name, "vi"));
}
/** K12-1b: an integrated subject extends a core subject (by name, in the school's GDPT programmes). */
export const INTEGRATED_CORE: Record<string, string[]> = {
  "Toán (tiếng Anh)": ["Toán"],
  "Khoa học (tiếng Anh)": ["Khoa học tự nhiên", "Khoa học", "Tự nhiên và Xã hội"],
  "Tiếng Anh tích hợp": ["Ngoại ngữ 1"],
};

export type StudentStatus = "active" | "graduated" | "left";
export type AdvisorRole =
  "homeroom" | "cas" | "ee" | "tok" | "ce" | "pp" | "cp" | "exhibition" | "advisor";
export const ADVISOR_ROLES: AdvisorRole[] = [
  "homeroom",
  "cas",
  "ee",
  "tok",
  "ce",
  "pp",
  "cp",
  "exhibition",
  "advisor",
];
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
  /** K12-1b: an enrichment subject extends this core subject */
  coreSubjectId: string | null;
  standards: number;
  name: string;
  group: string;
  grades: number[];
  /** K12-MB-1: "managebac" when imported from ManageBac */
  source: "school" | "gdpt2018" | "managebac";
  active: boolean;
}
export interface SchoolProgramme {
  id: string;
  preset: ProgrammePreset;
  kind: ProgrammeKind;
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
  /** K12-R-1: what this person may change: every programme (and the school-wide steps), or some */
  scope?: {
    all: boolean;
    manager: boolean;
    programmes: string[];
    qa?: boolean;
    /** CP-1: what the caller leads as a Subject Lead */
    leads?: { programmeId: string; subjectId: string | null; group: string | null }[];
  };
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

// ── K12-1b: standards and the links between them ───────────────────────────────────────────
export type LinkRelation = "equivalent" | "partial" | "broader" | "narrower";
export const LINK_RELATIONS: LinkRelation[] = ["equivalent", "partial", "broader", "narrower"];
export interface SchoolStandard {
  id: string;
  subjectId: string;
  grade: number | null;
  code: string;
  description: string;
  topic: string;
  framework: StandardFramework;
  source: "school" | "moet2018";
  active: boolean;
}
export interface StandardLink {
  id: string;
  fromId: string;
  toId: string;
  relation: LinkRelation;
  note: string;
  state: "proposed" | "approved" | "rejected";
  proposedBy: string;
  proposedByMe: boolean;
  decidedBy: string | null;
  decisionNote: string;
}
/** GET /v1/school/standards?subjectId=… — a subject's standards, their links and the standards at the other end. */
export interface StandardsView {
  subjectId: string;
  standards: SchoolStandard[];
  links: StandardLink[];
  /** the standards of other subjects that the links point to */
  linked: (SchoolStandard & { subjectName: string; programmeName: string })[];
  canManage: boolean;
  canPropose: boolean;
  /** MOET lower-secondary requirements can be loaded into this subject */
  canLoadMoet: boolean;
}

// ── K12-1c: Course Studio content linked to standards; the matrices ──────────────────────────
/** The blocks a standard can be linked to (questions and tasks; not headings, text, pictures). */
export const LINKABLE_BLOCKS = [
  "quiz",
  "practice",
  "speaking",
  "eagle_match",
  "time_detective",
  "mission_box",
  "reflection",
  "vocab",
] as const;
export interface ContentCourse {
  ref: string;
  title: string;
  level: string;
  lessons: number;
  links: number;
  canEdit: boolean;
}
export interface ContentLesson {
  id: string;
  title: string;
  blocks: { id: string; kind: string; label: string }[];
}
export interface ContentLink {
  lessonId: string;
  /** null: the whole lesson */
  blockId: string | null;
  standardId: string;
  code: string;
  description: string;
  subjectId: string;
}
/** GET /v1/school/content?course=… — a course's lessons and questions with their standards. */
export interface ContentView {
  course: { ref: string; title: string; level: string };
  /** the latest published version's content, or the draft before the first publication */
  from: "published" | "draft";
  lessons: ContentLesson[];
  links: ContentLink[];
  canEdit: boolean;
}

export interface CoverageRow {
  standard: SchoolStandard;
  lessons: number;
  questions: number;
  courses: string[];
}
/** GET /v1/school/matrix/coverage?subject=… — which standards the courses teach, by grade. */
export interface CoverageView {
  subjectId: string;
  grades: { number: number; label: string }[];
  rows: CoverageRow[];
  total: number;
  covered: number;
  /** taught in 3 lessons or more */
  repeated: number;
}

export interface CrosswalkSide {
  subjectId: string;
  subject: string;
  programme: string;
  grades: { number: number; label: string }[];
  total: number;
  /** standards with at least one approved link to the other side */
  linked: number;
}
/** GET /v1/school/matrix/crosswalk?a=…&b=… — approved links between two subjects' standards. */
export interface CrosswalkView {
  a: CrosswalkSide;
  b: CrosswalkSide;
  /** grade of A × grade of B → number of approved links (null grade = no grade) */
  cells: { a: number | null; b: number | null; count: number }[];
  rows: {
    standard: SchoolStandard;
    links: {
      standardId: string;
      code: string;
      description: string;
      grade: number | null;
      relation: LinkRelation;
    }[];
  }[];
}

// ── K12-2a: bell schedule, holidays, timetables by period (ADR-088) ─────────────────────────
export type PeriodKind = "lesson" | "break";
export interface SchoolPeriod {
  id: string;
  label: string;
  /** "HH:MM", Viet Nam time */
  startsAt: string;
  endsAt: string;
  kind: PeriodKind;
}
export interface SchoolHoliday {
  id: string;
  yearId: string;
  label: string;
  startsOn: string;
  endsOn: string;
}
export type TimetableCycle = "weekly" | "rotation";
export interface SchoolTimetable {
  id: string;
  yearId: string;
  label: string;
  cycle: TimetableCycle;
  /** ISO weekdays (1 = Monday) taught (weekly) or on which the rotation advances */
  weekdays: number[];
  /** rotation: Day 1 … Day N */
  cycleDays: number;
  startsOn: string;
  endsOn: string;
  generatedAt: string | null;
  sessions: number;
  slots: number;
}
export interface TimetableSlot {
  /** weekly: ISO weekday; rotation: the day of the cycle */
  day: number;
  periodId: string;
  classId: string;
  room: string | null;
}
export interface TimetableClass {
  classId: string;
  name: string;
  subject: string;
  grade: string | null;
  /** the main teacher first, then co-teachers (observers do not teach) */
  teacherIds: string[];
  room: string | null;
  learners: number;
}
export type ClashKind = "teacher" | "room" | "student";
export interface TimetableClash {
  day: number;
  periodId: string;
  kind: ClashKind;
  /** the teacher's name, the room, or how many students */
  what: string;
  classIds: string[];
}
/** GET /v1/school/timetable?programme=&year=&timetable= */
export interface TimetableView {
  programme: { id: string; name: string };
  years: { id: string; label: string; current: boolean; startsOn: string; endsOn: string }[];
  yearId: string | null;
  periods: SchoolPeriod[];
  holidays: SchoolHoliday[];
  timetables: SchoolTimetable[];
  timetable: SchoolTimetable | null;
  slots: TimetableSlot[];
  classes: TimetableClass[];
  teachers: { id: string; name: string }[];
  clashes: TimetableClash[];
  /** school days of the selected timetable (weekdays minus holidays) */
  schoolDays: number;
  canManage: boolean;
}
export interface TimetableImportRow {
  /** the class name as on the School page */
  class: string;
  day: number;
  /** the period label */
  period: string;
  room?: string | null;
}
export interface GenerateResult {
  /** school days from today (or the start) to the end */
  days: number;
  created: number;
  removed: number;
  /** future sessions kept because they already have a mark, an excuse or a make-up */
  kept: number;
  preview: boolean;
}

// ── K12-2b: daily homeroom attendance (ADR-089) ─────────────────────────────────────────────
export type HomeroomMark = "present" | "late" | "absent" | "excused";
export const HOMEROOM_MARKS: HomeroomMark[] = ["present", "late", "absent", "excused"];
export interface HomeroomRef {
  id: string;
  name: string;
  yearId: string;
  year: string;
  programme: string;
  teacher: string | null;
  members: number;
  /** the caller is its form teacher */
  mine: boolean;
}
export interface HomeroomDayStudent {
  learnerId: string;
  name: string;
  mark: HomeroomMark | null;
  /** staff and the form teacher only */
  note: string | null;
  /** an accepted request to be excused from a session that day */
  excuse: boolean;
  /** the student's lessons that day, by period of the programme (K12-2a sessions) */
  periods: { periodId: string; className: string; mark: "present" | "late" | "absent" | null }[];
}
/** GET /v1/school/homeroom-attendance?homeroom=&date= */
export interface HomeroomDay {
  homerooms: HomeroomRef[];
  homeroom: HomeroomRef | null;
  date: string;
  /** a holiday's name, "weekend", or null on a school day */
  dayOff: string | null;
  periods: { id: string; label: string; startsAt: string }[];
  students: HomeroomDayStudent[];
  canMark: boolean;
}
/** GET /v1/school/homeroom-attendance/month?homeroom=&month=YYYY-MM */
export interface HomeroomMonth {
  homeroomId: string;
  month: string;
  /** every date of the month with at least one mark */
  days: string[];
  students: {
    learnerId: string;
    name: string;
    marks: Record<string, HomeroomMark>;
    counts: Record<HomeroomMark, number>;
  }[];
}

// ── K12-MB-1: ManageBac, read-only — the structure (ADR-090) ─────────────────────────────────
export interface ManagebacView {
  connected: boolean;
  host: string | null;
  school: string | null;
  grants: number;
  setAt: string | null;
  lastImport: StructurePlan | null;
  /** K12-MB-2a: the last teachers / classes / homerooms run, and the centers classes may go to */
  lastPeople: PeoplePlan | null;
  centers: { id: string; name: string }[];
  /** the org admin sets the token; staff with school:manage import */
  canConnect: boolean;
  canImport: boolean;
  secretsReady: boolean;
  /** K12-MB-3a: the student data privacy agreement in force (the latest recorded), if any */
  dpa?: StudentDpa | null;
  /** K12-MB-3c: the basis for showing students' photos to staff (the latest recorded) */
  photoBasis?: { source: string; recordedAt: string } | null;
  /** K12-MB-sync: the nightly sync is on; its last run (or the run going on) */
  sync?: { nightly: boolean; running: boolean; last: MbSyncRun | null };
}
/** K12-MB-sync: one run of the ManageBac sync */
export interface MbSyncRun {
  startedAt: string;
  finishedAt: string | null;
  /** why it ran: the night, or someone's "Run now" */
  trigger: "night" | "manual";
  ok: boolean;
  /** what each step did, in a few words each (counts); the first error if it stopped */
  steps: { step: string; ok: boolean; detail: string }[];
  error?: string;
}
/** K12-MB-3a: a signed student data privacy agreement between the school and OGC */
export interface StudentDpa {
  signedOn: string;
  version: string;
  reference: string;
  signatory: string;
  recordedAt: string;
}
export type PlanHow = "linked" | "matched" | "create" | "missing" | "outside" | "exists";
export interface StructurePlan {
  at: string;
  applied: boolean;
  /** matched years aligned to ManageBac (dates; terms ManageBac does not have removed) */
  align?: boolean;
  school: string | null;
  programmes: { code: string; name: string; preset: string; ogc: string | null; how: PlanHow }[];
  years: {
    code: string;
    name: string;
    startsOn: string;
    endsOn: string;
    ogc: string | null;
    how: PlanHow;
    terms: { name: string; startsOn: string; endsOn: string; how: PlanHow }[];
    holidays: { from: string; to: string; how: PlanHow }[];
    /** align: the OGC year's new dates, and the OGC terms removed */
    dates?: { from: string; to: string };
    removeTerms?: string[];
  }[];
  subjects: { code: string; name: string; group: string; how: PlanHow }[];
  counts: {
    years: number;
    terms: number;
    holidays: number;
    subjects: number;
    linked: number;
  };
}

// ── K12-MB-2a: teachers, classes, homerooms from ManageBac (ADR-091) ─────────────────────────
export interface PeoplePlan {
  at: string;
  applied: boolean;
  center: { id: string; name: string } | null;
  teachers: {
    /** already linked to an OGC teacher */
    linked: number;
    /** an OGC teacher with the same e-mail, linked now */
    matched: number;
    /** invited through the directory queue (no e-mail is sent) */
    invite: number;
    /** queued earlier, not created yet */
    waiting: number;
    /** the e-mail belongs to an OGC admin or staff member: not made a teacher */
    staff: string[];
  };
  classes: {
    linked: number;
    /** queued earlier, not created yet */
    waiting: number;
    create: number;
    /** attached now to their year, subject and grade */
    attach: number;
    coTeachers: number;
    setTeacher: number;
    /** classes not imported, and why */
    skipped: { noSubject: number; pastYear: number; noProgramme: number };
    byProgramme: { programme: string; classes: number }[];
    /** ManageBac subjects of classes that match no OGC subject, by ManageBac programme code */
    unmatchedSubjects?: { code: string; names: string[] }[];
    /** subjects made for classes (in their programme) because the structure import lacked them */
    newSubjects?: string[];
    /** attached classes moved to their right grade */
    regrade?: number;
  };
  homerooms: {
    create: number;
    linked: number;
    teacher: number;
    skipped: number;
    skippedGroups?: {
      name: string;
      code: string;
      grade: string;
      reason: "no_programme" | "no_year" | "no_grade";
    }[];
    /** homerooms moved to their right grade */
    regrade?: number;
  };
  /** the directory worker still has requests to apply: run again after it */
  pending: boolean;
  queued: number;
  failed: number;
  /**
   * MB-2i (owner 27/12): active ManageBac staff who teach no class and advise no homeroom, not in
   * OGC yet. The administrator chooses for each (staff with Basic access, teacher, or skip); the
   * nightly sync only counts them. `people` comes with a preview, never stored.
   */
  unassigned?: { count: number; skipped: number; people?: UnassignedPerson[] };
}
export interface UnassignedPerson {
  mbId: string;
  name: string;
  email: string;
}
export type UnassignedChoice = "staff" | "teacher" | "skip";
export type UnassignedResult =
  | { ok: true; staff: number; teachers: number; skipped: number; failed: number }
  | { ok: false; reason: string };

// ── K12-MB-2b: class timetables from ManageBac (ADR-092) ──────────────────────────────────────
export interface TimetableImportResult {
  /** classes handled in this call, and in all */
  done: number;
  total: number;
  /** the offset of the next call, null when every class is done */
  next: number | null;
  slots: number;
  /** classes with no timetable in ManageBac for their year */
  noSlots: number;
  /** classes whose timetable ManageBac did not give this time (left as they were) */
  unread?: number;
  /** ManageBac period numbers with no OGC period of that number (their slots were left out) */
  missingPeriods: { programme: string; periods: number[] }[];
  /** programmes that had no bell schedule: OGC made periods 1…N with placeholder times */
  placeholders: string[];
  /** years that already have another timetable for those dates (left alone) */
  skippedYears: string[];
  /** the "ManageBac" timetables written */
  timetables: { year: string; programme: string; id: string }[];
  /** ManageBac's period numbering by programme: shown number = API number + offset */
  offsets?: { programme: string; offset: number }[];
}

// ── K12-MB-3b: students and parents from ManageBac ───────────────────────────────────────────
/** One part of "Read from ManageBac": where the next part starts (null when everything is read). */
export interface StudentsRead {
  next: { kind: "student" | "parent" | "membership"; page: number } | null;
  /** rows read so far, per kind */
  counts: { students: number; parents: number; memberships: number };
  /** pages of the kind being read */
  page: number;
  pages: number;
}
export interface StudentsPlan {
  at: string;
  applied: boolean;
  readAt: string | null;
  read: { students: number; parents: number; memberships: number };
  students: {
    linked: number;
    matched: number;
    create: number;
    waiting: number;
    skipped: { reason: "no_programme" | "email_in_use" | "over_cap"; n: number }[];
  };
  guardians: {
    linked: number;
    matched: number;
    create: number;
    claims: number;
    waiting: number;
    skipped: { reason: "no_email" | "email_in_use"; n: number }[];
  };
  /** OGC records written now: student profiles, school-year enrolments, homeroom places */
  records: { students: number; enrolments: number; homerooms: number };
  /** students to add to their ManageBac classes, and in how many classes */
  roster: { learners: number; classes: number };
  /** the learner limit, the learners now, what this import would add */
  cap: { limit: number; now: number };
  /** parent links still to verify (by another staff member, D-14); students with no consent yet */
  toVerify: number;
  toConsent: number;
  queued: number;
  failed: number;
  /** the import stopped to answer in time: press again to go on */
  more: boolean;
}
/** K12-MB-3b: verifying parents or recording consent, one part at a time */
export interface StudentsStepResult {
  done: number;
  left: number;
  failed: number;
  reason?: string;
}

// ── K12-R-1: academic positions ────────────────────────────────────────────────────────────────
export interface SchoolPosition {
  id: string;
  principalId: string;
  name: string;
  /** K12-R-2: the account the role sits on */
  role: "staff" | "teacher" | null;
  kind: "academic_manager" | "coordinator" | "qa" | "subject_lead";
  /** a coordinator's programme (null: the academic manager, or the MOET coordinator) */
  programmeId: string | null;
  programmeName: string | null;
  /** the MOET coordinator: every GDPT 2018 programme */
  moet: boolean;
  /** CP-1: a Subject Lead leads one subject, or one subject group, of the programme */
  subjectId?: string | null;
  subjectName?: string | null;
  subjectGroup?: string | null;
  appointedBy: string;
  appointedAt: string;
}
export interface SchoolPositions {
  positions: SchoolPosition[];
  /** the teachers and staff members a position may go to */
  people: { id: string; name: string; role: "staff" | "teacher" }[];
  /** the school's administrator appoints the academic manager */
  canAppointManager: boolean;
  /** the academic manager (or the administrator) appoints coordinators */
  canAppointCoordinators: boolean;
  /** CP-1: the programmes whose Subject Leads the caller appoints (their coordinators, the manager) */
  subjectLeadProgrammes?: string[];
}

// ── K12-MB-4: ManageBac units (with their planner) and coursework, read only ────────────────────
export type UnitsReadNext =
  { phase: "list"; page: number; run: string } | { phase: "detail"; run: string } | null;
export interface UnitsRead {
  next: UnitsReadNext;
  phase: "list" | "detail" | "done";
  /** the list: page read, pages in all */
  page: number;
  pages: number;
  /** units of this run so far (list), skipped (subject not imported) */
  seen: number;
  skipped: number;
  /** planners read in this call, and left */
  details: number;
  left: number;
  /** units ManageBac no longer has, archived at the end of the list (null: guard held them) */
  archived: number | null;
}
export interface MbUnitsState {
  courses: number;
  units: number;
  /** units whose planner is still to read */
  left: number;
  classes: number;
  tasks: number;
  classesWithTasks: number;
  /** K12-3a: results read from ManageBac's gradebooks */
  results?: number;
}
/** K12-3a: a part of reading ManageBac's gradebooks (class × term, from an offset) */
export interface GradesRead {
  done: number;
  total: number;
  next: number | null;
  results: number;
  /** class-terms ManageBac did not answer for this time (left as they were) */
  unread: number;
}
export interface TasksRead {
  done: number;
  total: number;
  next: number | null;
  tasks: number;
  /** classes ManageBac did not answer for this time (left as they were) */
  unread: number;
}

// ── CP-1: assessment criteria and Subject Leads ─────────────────────────────────────────────────
/** the scale a criterion is assessed on (versioned scales come with the gradebook, K12-3) */
export type CriterionScale = "myp_0_8" | "pyp_5" | "dp_1_7" | "letter_a_e";
export const CRITERION_SCALES: { key: CriterionScale; label: string }[] = [
  { key: "myp_0_8", label: "Levels 0–8 (MYP)" },
  { key: "pyp_5", label: "Emerging … Extending (PYP)" },
  { key: "dp_1_7", label: "Grades 1–7 (DP)" },
  { key: "letter_a_e", label: "Letters A–E (TOK, EE)" },
];
/** PYP's 5-level scale, official from 2026-2027 (owner, 27/12) */
export const PYP_LEVELS = ["Emerging", "Developing", "Demonstrating", "Connecting", "Extending"];

/**
 * The MYP assessment criteria by subject group: IB's official criterion names only (no
 * descriptors, no guide text). Matched to a subject by its group name.
 */
export const IB_MYP_CRITERIA: { group: string; aliases: string[]; criteria: string[] }[] = [
  {
    group: "Language and literature",
    aliases: ["language and literature", "language literature", "language a"],
    criteria: ["Analysing", "Organizing", "Producing text", "Using language"],
  },
  {
    group: "Language acquisition",
    aliases: ["language acquisition", "language b"],
    criteria: ["Listening", "Reading", "Speaking", "Writing"],
  },
  {
    group: "Individuals and societies",
    aliases: ["individuals and societies", "individuals societies"],
    criteria: [
      "Knowing and understanding",
      "Investigating",
      "Communicating",
      "Thinking critically",
    ],
  },
  {
    group: "Sciences",
    aliases: ["sciences", "science"],
    criteria: [
      "Knowing and understanding",
      "Inquiring and designing",
      "Processing and evaluating",
      "Reflecting on the impacts of science",
    ],
  },
  {
    group: "Mathematics",
    aliases: ["mathematics", "maths", "math"],
    criteria: [
      "Knowing and understanding",
      "Investigating patterns",
      "Communicating",
      "Applying mathematics in real-life contexts",
    ],
  },
  {
    group: "Arts",
    aliases: ["arts", "the arts", "visual arts", "performing arts"],
    criteria: ["Investigating", "Developing", "Creating or performing", "Evaluating"],
  },
  {
    group: "Physical and health education",
    aliases: ["physical and health education", "phe", "physical health education"],
    criteria: [
      "Knowing and understanding",
      "Planning for performance",
      "Applying and performing",
      "Reflecting and improving performance",
    ],
  },
  {
    group: "Design",
    aliases: ["design"],
    criteria: [
      "Inquiring and analysing",
      "Developing ideas",
      "Creating the solution",
      "Evaluating",
    ],
  },
  // CP-1b: the MYP projects (matched by the subject's name; their group is often "Core")
  {
    group: "Personal project",
    aliases: ["personal project", "pp"],
    criteria: ["Planning", "Applying skills", "Reflecting"],
  },
  {
    group: "Community project",
    aliases: ["community project", "cp"],
    criteria: ["Planning", "Applying skills", "Reflecting"],
  },
];
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/**
 * The MYP criteria for a subject: by its group name, else (CP-1b) by its own name — ManageBac
 * schools may file subjects named after a group ("Sciences") under a group such as "Subject
 * groups", and the projects under "Core". null: no MYP criteria.
 */
export function mypCriteriaFor(group: string, name = ""): string[] | null {
  const find = (x: string) => {
    const g = norm(x);
    return g ? IB_MYP_CRITERIA.find((c) => c.aliases.some((a) => norm(a) === g)) : undefined;
  };
  const hit = find(group) ?? find(name);
  return hit ? hit.criteria : null;
}

export interface SchoolCriterion {
  id: string;
  subjectId: string;
  code: string;
  name: string;
  scale: CriterionScale;
  sort: number;
  source: "school" | "ib_myp";
}
export interface CriteriaSubject {
  id: string;
  name: string;
  group: string;
  grades: number[];
  /** the caller may change this subject's criteria (coordinator, academic manager, Subject Lead) */
  canEdit: boolean;
  criteria: SchoolCriterion[];
}
export interface CriteriaView {
  programmeId: string;
  preset: string;
  subjects: CriteriaSubject[];
  /** an MYP programme: the official A–D criteria can be added by subject group */
  mypPreset: boolean;
}
export interface MypPresetResult {
  added: number;
  subjects: number;
  /** subject groups no MYP criteria were found for */
  unmatched: string[];
}

// ── CP-2: curriculum frames (coordinator) and year plans (Subject Lead) ─────────────────────────
export interface CurriculumFrame {
  id: string;
  subjectId: string;
  gradeId: string | null;
  unitsMin: number | null;
  unitsMax: number | null;
  /** the weeks the year's units should cover */
  weeks: number | null;
  /** each criterion of the subject assessed summatively at least this often in the year */
  summativeMin: number | null;
  /** the share (%) of the grade's standards the units must cover */
  standardsPct: number | null;
  submitBy: string | null;
  approveBy: string | null;
  note: string | null;
}
export type PlanState = "draft" | "submitted" | "approved" | "archived";
/** how a plan stands against its frame (null: the frame does not ask) */
export interface PlanCheck {
  units: { n: number; min: number | null; max: number | null; ok: boolean | null };
  weeks: { n: number; target: number | null; ok: boolean | null };
  criteria: {
    id: string;
    code: string;
    name: string;
    n: number;
    min: number | null;
    ok: boolean | null;
  }[];
  standards: {
    covered: number;
    total: number;
    pct: number | null;
    target: number | null;
    ok: boolean | null;
  };
  /** the plan is late against the frame's dates */
  late: { submit: boolean; approve: boolean };
}
export interface YearPlan {
  id: string;
  subjectId: string;
  gradeId: string | null;
  courseRef: string;
  courseTitle: string;
  state: PlanState;
  /** approved and the year is running */
  teaching: boolean;
  submittedBy: string | null;
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  returnNote: string | null;
  check: PlanCheck;
  /** the classes of the subject and grade this year, and how many follow the plan's course */
  classes: number;
  following: number;
  /** CP-3: the tasks of the classes following it, and how many are linked to a unit or criteria */
  tasks?: { total: number; linked: number };
}
export interface PlansView {
  yearId: string;
  programmeId: string;
  yearLabel: string;
  current: boolean;
  /** the rows: each active subject with each of its grades (null: a subject without grades) */
  rows: {
    subjectId: string;
    subject: string;
    group: string;
    gradeId: string | null;
    grade: string | null;
  }[];
  frames: CurriculumFrame[];
  plans: YearPlan[];
  /** the courses a plan can use, by subject (and grade) */
  courses: {
    ref: string;
    title: string;
    subjectId: string;
    gradeId: string | null;
    ownerName: string;
  }[];
  /** the caller sets frames and approves plans (coordinator, academic manager, administrators) */
  canFrame: boolean;
  /** the subjects whose plans the caller writes (Subject Lead; all when canFrame) */
  canPlan: string[];
}
/** CP-2b: a ManageBac unit offered to start a year plan from */
export interface MbPlanUnit {
  id: string;
  title: string;
  weeks: number | null;
  startsOn: string | null;
  /** this year's classes that use it */
  classes: number;
  /** its planner has been read */
  planned: boolean;
  /** it starts within the year, or runs in one of its classes */
  thisYear: boolean;
}

// ── K12-3a: a class's gradebook ───────────────────────────────────────────────────────────────
export type ResultStatus = "graded" | "na" | "exempt" | "complete" | "incomplete" | "submitted";
export interface GradebookCell {
  taskId: string;
  learnerId: string;
  points: number | null;
  maxPoints: number | null;
  /** the grade given: 7, B-, … */
  mark: string | null;
  /** MYP criterion levels, PYP strand levels */
  levels: { code: string; score: number }[];
  status: ResultStatus;
  comment: string | null;
  gradedAt: string | null;
  source: "managebac" | "ogc";
}
export interface ClassGradebook {
  classId: string;
  /** the programme's preset (ib_myp, ib_dp, ib_pyp, …): how cells read */
  preset: string;
  terms: { id: string; label: string; from: string; to: string }[];
  tasks: {
    id: string;
    title: string;
    kind: "formative" | "summative" | "other";
    dueAt: string | null;
    source: "managebac" | "ogc";
    unitId: string | null;
    /** K12-3b: an OGC task's grading — its criteria (levels), points and boundaries, publication */
    criteria?: { code: string; name: string; scale: CriterionScale }[];
    maxPoints?: number | null;
    boundaries?: GradeBoundary[] | null;
    publishedAt?: string | null;
  }[];
  learners: { id: string; name: string }[];
  /** K12-3b: the caller grades the class's OGC tasks (its teachers, coordinator, Subject Lead) */
  canGrade?: boolean;
  cells: GradebookCell[];
  /** the subject's criteria, to name the levels */
  criteria: { code: string; name: string }[];
  /** when the class last had a result */
  lastGradedAt: string | null;
}

// ── K12-3b: grading in OGC; families see published results ─────────────────────────────────
/** the lowest points for a grade (DP 1–7): the highest grade reached is given */
export interface GradeBoundary {
  grade: string;
  min: number;
}
export function gradeFor(
  points: number | null,
  b: GradeBoundary[] | null | undefined,
): string | null {
  if (points === null || !b?.length) return null;
  const hit = [...b].sort((x, y) => y.min - x.min).find((x) => points >= x.min);
  return hit ? hit.grade : null;
}
/** the levels a criterion's scale takes */
export const SCALE_RANGE: Record<CriterionScale, { min: number; max: number }> = {
  myp_0_8: { min: 0, max: 8 },
  pyp_5: { min: 1, max: 5 },
  dp_1_7: { min: 1, max: 7 },
  letter_a_e: { min: 1, max: 5 },
};
/** how a level reads: PYP's 5 levels by name, letters A–E, numbers otherwise */
export function levelLabel(scale: CriterionScale | undefined, score: number): string {
  if (scale === "pyp_5") return PYP_LEVELS[score - 1] ?? String(score);
  if (scale === "letter_a_e") return "EDCBA"[score - 1] ?? String(score);
  return String(score);
}
/** a result a teacher enters for one learner */
export interface ResultInput {
  learnerId: string;
  status: "graded" | "na" | "exempt" | "complete" | "incomplete";
  levels?: { code: string; score: number }[];
  points?: number | null;
  /** given when there are no boundaries (else OGC works it out from the points) */
  mark?: string | null;
  comment?: string | null;
}
/** a learner's (or a guardian's child's) published results */
export interface MyResults {
  learners: {
    id: string;
    name: string;
    results: {
      taskId: string;
      title: string;
      kind: "formative" | "summative" | "other";
      className: string;
      subject: string;
      dueAt: string | null;
      publishedAt: string;
      status: ResultStatus;
      levels: { code: string; name: string; label: string }[];
      points: number | null;
      maxPoints: number | null;
      mark: string | null;
      comment: string | null;
    }[];
  }[];
}

// ── K12-3c: term grades (the teacher sets them, OGC suggests) ─────────────────────────────────
/** MYP: the four criteria's total (0–32) → 1–7, as SNA's report cards print them (IB's bands) */
export const MYP_BOUNDARIES: GradeBoundary[] = [
  { grade: "7", min: 28 },
  { grade: "6", min: 24 },
  { grade: "5", min: 19 },
  { grade: "4", min: 15 },
  { grade: "3", min: 10 },
  { grade: "2", min: 6 },
  { grade: "1", min: 0 },
];
/**
 * OGC's suggestion from a term's levels (oldest first): the level met most often, and among
 * equals the most recent — the teacher's judgement decides, OGC never averages for them.
 */
export function suggestLevel(levels: number[]): number | null {
  if (!levels.length) return null;
  const count = new Map<number, number>();
  for (const l of levels) count.set(l, (count.get(l) ?? 0) + 1);
  const top = Math.max(...count.values());
  for (let i = levels.length - 1; i >= 0; i--) if (count.get(levels[i]!) === top) return levels[i]!;
  return null;
}
export interface TermGradeEvidence {
  task: string;
  due: string | null;
  score: number;
}
export interface TermGradeRow {
  learnerId: string;
  name: string;
  state: "draft" | "final" | null;
  /** per criterion / strand code: what is set, what OGC suggests, the term's evidence */
  levels: Record<
    string,
    { set: number | null; suggested: number | null; evidence: TermGradeEvidence[] }
  >;
  /** the grade set (DP 1–7, MYP's from the total), and OGC's suggestion */
  grade: { set: string | null; suggested: string | null };
  /** MYP: the total of the four criteria when all are set */
  total: number | null;
  comment: string | null;
  setBy: string | null;
  setAt: string | null;
}
export interface ClassTermGrades {
  classId: string;
  preset: string;
  terms: { id: string; label: string; from: string; to: string }[];
  term: { id: string; label: string; from: string; to: string } | null;
  criteria: { code: string; name: string; scale: CriterionScale }[];
  /** MYP: the total → grade boundaries of the year */
  boundaries: GradeBoundary[] | null;
  /** the class grades with a 1–7 grade (DP) rather than levels only */
  gradeScale: "myp" | "dp" | "levels";
  rows: TermGradeRow[];
  canSet: boolean;
}
export interface TermGradesStatus {
  yearId: string;
  terms: { id: string; label: string; from: string; to: string }[];
  term: string | null;
  classes: {
    classId: string;
    name: string;
    subject: string;
    teachers: string[];
    learners: number;
    final: number;
    draft: number;
  }[];
  /** MYP: the year's boundaries, and whether the caller sets them */
  boundaries: GradeBoundary[] | null;
  canSetBoundaries: boolean;
}

// ── RC-1: report periods, checks before the cards, the card ─────────────────────────────────
/**
 * RC-3 (owner 28/12): IB approaches to learning — the five skill categories and their ten
 * clusters (IB's official names; no IB descriptor text). A subject picks 1–2 a period and the
 * teacher records each learner's level.
 */
export const ATL_CLUSTERS = [
  { code: "communication", category: "Communication", name: "Communication" },
  { code: "collaboration", category: "Social", name: "Collaboration" },
  { code: "organization", category: "Self-management", name: "Organization" },
  { code: "affective", category: "Self-management", name: "Affective" },
  { code: "reflection", category: "Self-management", name: "Reflection" },
  { code: "information-literacy", category: "Research", name: "Information literacy" },
  { code: "media-literacy", category: "Research", name: "Media literacy" },
  { code: "critical-thinking", category: "Thinking", name: "Critical thinking" },
  { code: "creative-thinking", category: "Thinking", name: "Creative thinking" },
  { code: "transfer", category: "Thinking", name: "Transfer" },
] as const;
export type AtlSkill = (typeof ATL_CLUSTERS)[number]["code"];
export const ATL_LEVELS = ["novice", "learner", "practitioner", "expert"] as const;
export type AtlLevel = (typeof ATL_LEVELS)[number];
export const ATL_LEVEL_LABEL: Record<AtlLevel, string> = {
  novice: "Novice",
  learner: "Learner",
  practitioner: "Practitioner",
  expert: "Expert",
};
/** RC-3b: MYP interdisciplinary criteria (IB's names; levels 0–8) */
export const IDU_CRITERIA = [
  { code: "A", name: "Evaluating" },
  { code: "B", name: "Synthesizing" },
  { code: "C", name: "Reflecting" },
] as const;
export const TOK_GRADES = ["A", "B", "C", "D", "E"] as const;
export const CORE_STATUS = ["on_track", "needs_attention", "at_risk", "complete"] as const;
export type CoreStatus = (typeof CORE_STATUS)[number];
export type ReportCoreKind = "idu" | "tok" | "ee" | "cas";
/** RC-3b: a learner's interdisciplinary unit, TOK, extended essay and CAS for a period */
export interface ReportCore {
  idu?: {
    title: string | null;
    levels: Partial<Record<"A" | "B" | "C", number>>;
    comment: string | null;
  };
  tok?: { grade: (typeof TOK_GRADES)[number] | null; comment: string | null };
  ee?: { title: string | null; status: CoreStatus | null; comment: string | null };
  cas?: {
    status: CoreStatus | null;
    /** learning outcomes achieved and planned, of the seven */
    achieved: number | null;
    planned: number | null;
    experiences: string | null;
    comment: string | null;
  };
}
/** RC-3b, PYP: a unit of inquiry on the card (from the unit plan) */
export interface ReportUnit {
  id: string;
  title: string;
  from: string;
  to: string;
  theme: string[];
  centralIdea: string | null;
  lines: string | null;
  keyConcepts: string[];
}

/** RC-3: the period's letter to families, in English and Vietnamese, and who signs it */
export interface ReportLetter {
  en: string;
  vi: string;
  signers: { name: string; title: string }[];
}
/** RC-3: a class's ATL for a report period (the class's teachers, the coordinator, the subject lead) */
export interface ClassAtl {
  periods: { id: string; label: string; termLabel: string }[];
  periodId: string | null;
  /** the period's report card is released for some learner: changes go to a reissue */
  released: boolean;
  skills: AtlSkill[];
  learners: { id: string; name: string; levels: Partial<Record<AtlSkill, AtlLevel>> }[];
}

export interface ReportSections {
  /** the homeroom teacher's comment and the homeroom's attendance */
  homeroom: boolean;
  /** MYP: all four criteria, the total /32 and the 1–7 grade (the year's last card) */
  finalGrade: boolean;
  /** each subject's attendance */
  attendance: boolean;
  /** RC-3: each subject's ATL skills of the period, with the learner's level (IB programmes) */
  atl?: boolean;
  /** RC-3b, MYP: the interdisciplinary unit (IDU), criteria A–C */
  idu?: boolean;
  /** RC-3b, DP: the Core — TOK, the extended essay, CAS */
  core?: boolean;
  /** RC-3b, PYP: the period's units of inquiry, from the unit plans */
  uoi?: boolean;
}
export interface ReportPeriod {
  id: string;
  yearId: string;
  termId: string;
  termLabel: string;
  label: string;
  kind: "interim" | "term" | "final";
  /** its number (DP counts on over two years: Interim 3, Semester 3 …) */
  seq: number;
  closesOn: string | null;
  releasesOn: string | null;
  sections: ReportSections;
  /** RC-3: the letter to families (null: none yet) */
  letter: ReportLetter | null;
}
export interface ReportPeriodsView {
  yearId: string;
  terms: { id: string; label: string; from: string; to: string }[];
  periods: ReportPeriod[];
  /** the academic manager (and the administrators) set the periods */
  canManage: boolean;
}
/** what the QA check finds before a card goes out (design §5.6) */
export type ReportIssue =
  | { code: "grade_missing"; subject: string }
  | { code: "grade_not_final"; subject: string }
  | { code: "comment_missing"; subject: string }
  | { code: "other_name"; subject: string; name: string }
  | { code: "no_level"; subject: string }
  | { code: "criteria_incomplete"; subject: string }
  | { code: "homeroom_comment_missing" }
  | { code: "attendance_unmarked"; sessions: number }
  | { code: "atl_missing"; subject: string }
  | { code: "core_missing"; kind: ReportCoreKind }
  | { code: "units_missing" };
export interface ReportLearnerRow {
  learnerId: string;
  name: string;
  homeroom: string | null;
  subjects: number;
  issues: ReportIssue[];
  /** the caller writes this learner's homeroom comment */
  canComment: boolean;
  /** RC-2: approval and release */
  state: ReportCardState;
}
/** RC-2: where a learner's card stands */
export interface ReportCardState {
  /** approved as it stands now */
  approved: boolean;
  /** approved once, but the card has changed since */
  changedSinceApproval: boolean;
  /** the latest version released to the family */
  version: number | null;
  releasedAt: string | null;
  /** released, and the card has changed since: reissue it */
  changedSinceRelease: boolean;
}
/** RC-2: one released version (newest first on a card) */
export interface ReportCardVersion {
  id: string;
  version: number;
  releasedAt: string;
  releasedBy: string;
  approvedBy: string;
  reason: string | null;
}
export interface ReportLearners {
  period: ReportPeriod;
  /** RC-2: the programme's coordinator (the academic manager, the administrators) approves and releases */
  canApprove: boolean;
  homerooms: { id: string; name: string }[];
  rows: ReportLearnerRow[];
}
export interface ReportCardSubject {
  classId: string;
  className: string;
  subject: string;
  group: string;
  teachers: string[];
  criteria: { code: string; name: string; level: string | null }[];
  total: number | null;
  grade: string | null;
  comment: string | null;
  state: "draft" | "final" | null;
  attendance: { present: number; late: number; absent: number; sessions: number };
  /** RC-3: the class's ATL skills of the period and the learner's level (absent before RC-3) */
  atl?: { skill: AtlSkill; level: AtlLevel | null }[];
  /** PF-2: the portfolio posts the teacher chose for this subject (shared with families) */
  evidence?: {
    postId: string;
    title: string;
    onDate: string;
    tags: string[];
    photoId: string | null;
  }[];
}
export interface ReportCard {
  period: ReportPeriod;
  school: string;
  programme: string;
  year: string;
  learner: { id: string; name: string; grade: string | null };
  homeroom: {
    name: string;
    teacher: string | null;
    comment: string | null;
    attendance: { present: number; late: number; absent: number; excused: number; days: number };
  } | null;
  subjects: ReportCardSubject[];
  boundaries: GradeBoundary[] | null;
  issues: ReportIssue[];
  /** RC-3b: IDU (MYP), TOK, EE, CAS (DP), when the period shows them */
  core?: ReportCore;
  /** RC-3b, PYP: the period's units of inquiry */
  units?: ReportUnit[];
  /** RC-3b: the caller may write this learner's IDU / Core */
  canCore?: boolean;
  /** RC-2, staff: the card's state and its released versions */
  state?: ReportCardState;
  versions?: ReportCardVersion[];
  /** RC-2, a released card: its version and when */
  released?: { version: number; releasedAt: string };
}
/** RC-2: a learner's (a guardian's children's) released report cards, the latest version of each */
export interface MyReportCards {
  learners: {
    id: string;
    name: string;
    cards: {
      id: string;
      period: string;
      programme: string;
      year: string;
      version: number;
      releasedAt: string;
    }[];
  }[];
}

/** SP-2a: homeroom attendance read from ManageBac (year group × school day), in steps */
export interface AttendanceRead {
  done: number;
  total: number;
  next: number | null;
  /** marks written (new or changed) */
  marks: number;
  /** ManageBac marks gone (taken back upstream): removed */
  removed: number;
  /** days ManageBac did not answer for this time (left as they were) */
  unread: number;
  /** marks of students OGC does not know, or of a category OGC has no equivalent for */
  skipped: number;
}

/** SP-2b: class (per-period) attendance read from ManageBac — the last week again, or the backfill */
export interface ClassAttendanceRead {
  mode: "recent" | "backfill";
  /** class-days read in this step */
  read: number;
  /** class-days still to read in this mode */
  left: number;
  marks: number;
  removed: number;
  unread: number;
}

/** SP-2c: a class's period attendance read from ManageBac (read only), the latest class-days */
export interface ClassPeriodAttendance {
  /** class-days read from ManageBac in all (0: nothing read yet) */
  daysRead: number;
  /** the latest days with marks, oldest first, and their periods */
  days: { date: string; labels: string[] }[];
  learners: { id: string; name: string }[];
  cells: {
    learnerId: string;
    date: string;
    label: string;
    mark: "present" | "late" | "absent" | "excused";
  }[];
  /** the school year to today, every period read */
  summary: {
    learnerId: string;
    recorded: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
  }[];
}

/**
 * K12-C1 (owner 30/12): the school's classes, to browse as ManageBac's "Browse All Classes" and
 * EduOS's class cards: programme, subject group, grade, year, teachers, students, units, tasks.
 */
export interface SchoolClassRow {
  classId: string;
  name: string;
  /** ManageBac's id when the class came from there */
  mbId: string | null;
  programme: { id: string; name: string; preset: string };
  subject: string;
  group: string;
  grade: string | null;
  year: string;
  current: boolean;
  /** the main teacher first */
  teachers: { name: string; role: "teacher" | "co_teacher" | "observer" | "student_teacher" }[];
  students: number;
  units: number;
  tasks: number;
  summative: number;
  /** period attendance read from ManageBac, last 30 days (null: none read) */
  attendance: number | null;
  /** the caller teaches it */
  mine: boolean;
}
export interface SchoolClassList {
  range: "current" | "all";
  classes: SchoolClassRow[];
}
