/*
 * HB-1 (owner 29/12): the GDPT 2018 gradebook of a THCS / THPT subject class, and the rules of
 * Thông tư 22/2021/TT-BGDĐT (as amended by Thông tư 89/2026/TT-BGDĐT, in force 01/12/2026) that
 * the học bạ uses. The rules live here so the API, the web and the tests apply the same ones.
 *
 *  - A subject is assessed by score (thang điểm 10) or by comment (Đạt / Chưa đạt): by default
 *    Giáo dục thể chất, Nghệ thuật, Âm nhạc, Mỹ thuật, Hoạt động trải nghiệm hướng nghiệp and
 *    Nội dung giáo dục địa phương are by comment; the coordinator may change a subject.
 *  - Per semester: regular assessments (ĐĐGtx: 2 for ≤ 35 periods a year, 3 for 36–70, 4 above),
 *    a mid-term (ĐĐGgk) and an end-of-term (ĐĐGck) assessment.
 *  - ĐTBmhk = (ΣĐĐGtx + 2·ĐĐGgk + 3·ĐĐGck) / (số ĐĐGtx + 5); ĐTBmcn = (ĐTBmhkI + 2·ĐTBmhkII) / 3;
 *    both to one decimal.
 *  - A comment subject's semester: Đạt with every assessment taken, at least 2/3 of them Đạt,
 *    the end-of-term one among them; the year: the second semester's result.
 */

export type GdptAssess = "score" | "comment";
/** "8.5" (score) or "Đ" / "CĐ" (comment) */
export type GdptMark = string;
export type GdptLevel = "tot" | "kha" | "dat" | "chua_dat";

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
const COMMENT_SUBJECTS = [
  "the chat",
  "nghe thuat",
  "am nhac",
  "my thuat",
  "mi thuat",
  "trai nghiem",
  "dia phuong",
];
/** TT 22 Điều 5: the subjects assessed by comment, by their name */
export function gdptDefaultAssess(subjectName: string): GdptAssess {
  const n = fold(subjectName);
  return COMMENT_SUBJECTS.some((s) => n.includes(s)) ? "comment" : "score";
}

/** a score mark: 0–10, at most one decimal */
export function gdptScore(m: GdptMark | null | undefined): number | null {
  if (m == null) return null;
  const s = String(m).trim().replace(",", ".");
  if (!/^(10(\.0)?|\d(\.\d)?)$/.test(s)) return null;
  return Number(s);
}
/** a comment mark: true for Đạt, false for Chưa đạt */
export function gdptPass(m: GdptMark | null | undefined): boolean | null {
  if (m == null) return null;
  const s = fold(String(m).trim()).replace(/\s+/g, "");
  if (s === "d" || s === "dat") return true;
  if (s === "cd" || s === "chuadat") return false;
  return null;
}
export const round1 = (x: number) => Math.round(x * 10 + 1e-9) / 10;

/** ĐTBmhk, or null while an assessment is missing */
export function gdptTermAverage(
  tx: GdptMark[],
  gk: GdptMark | null,
  ck: GdptMark | null,
): number | null {
  const t = tx.map(gdptScore);
  const g = gdptScore(gk);
  const c = gdptScore(ck);
  if (!t.length || t.some((x) => x === null) || g === null || c === null) return null;
  const sum = (t as number[]).reduce((a, x) => a + x, 0);
  return round1((sum + 2 * g + 3 * c) / (t.length + 5));
}
/** ĐTBmcn */
export function gdptYearAverage(hk1: number | null, hk2: number | null): number | null {
  return hk1 === null || hk2 === null ? null : round1((hk1 + 2 * hk2) / 3);
}
/** a comment subject's semester: Đạt / Chưa đạt, null while an assessment is missing */
export function gdptTermPass(
  tx: GdptMark[],
  gk: GdptMark | null,
  ck: GdptMark | null,
): boolean | null {
  const all = [...tx, gk, ck].map(gdptPass);
  if (!tx.length || all.some((x) => x === null)) return null;
  const passed = all.filter(Boolean).length;
  return all.at(-1) === true && passed * 3 >= all.length * 2;
}

/** one subject's result in a semester or the year */
export type GdptSubjectResult =
  { assess: "score"; avg: number | null } | { assess: "comment"; pass: boolean | null };

/**
 * TT 22 Điều 9: kết quả học tập of a semester or the year, from every subject's result; null
 * while a subject has none. "Ít nhất 6 môn": when fewer than 6 subjects are scored (an
 * integrated school's MOET subjects), every scored subject must reach the mark.
 */
export function gdptLearning(subjects: GdptSubjectResult[]): GdptLevel | null {
  if (!subjects.length) return null;
  const scores: number[] = [];
  let fails = 0;
  for (const s of subjects) {
    if (s.assess === "score") {
      if (s.avg === null) return null;
      scores.push(s.avg);
    } else {
      if (s.pass === null) return null;
      if (!s.pass) fails++;
    }
  }
  const six = Math.min(6, scores.length);
  const atLeast = (x: number) => scores.filter((a) => a >= x).length >= six;
  if (fails === 0 && scores.every((a) => a >= 6.5) && atLeast(8)) return "tot";
  if (fails === 0 && scores.every((a) => a >= 5) && atLeast(6.5)) return "kha";
  if (fails <= 1 && atLeast(5) && scores.every((a) => a >= 3.5)) return "dat";
  return "chua_dat";
}

export type GdptTitle = "xuat_sac" | "gioi";
/** TT 22 Điều 15: Học sinh Xuất sắc / Giỏi for the year */
export function gdptTitle(
  conduct: GdptLevel | null,
  learning: GdptLevel | null,
  subjects: GdptSubjectResult[],
): GdptTitle | null {
  if (conduct !== "tot" || learning !== "tot") return null;
  const scores = subjects.flatMap((s) => (s.assess === "score" && s.avg !== null ? [s.avg] : []));
  return scores.filter((a) => a >= 9).length >= Math.min(6, scores.length) && scores.length
    ? "xuat_sac"
    : "gioi";
}

export type GdptOutcome = "len_lop" | "kiem_tra_lai" | "ren_luyen_he" | "o_lai_lop";
/**
 * TT 22 Điều 12–13 (with TT 89/2026's Điều 14): up a grade with conduct and learning Đạt or
 * better and at most 45 days absent; else a summer re-assessment (learning Chưa đạt), summer
 * conduct training (conduct Chưa đạt), or staying down (more than 45 days absent). The school's
 * council decides; OGC only proposes.
 */
export function gdptOutcome(
  conduct: GdptLevel | null,
  learning: GdptLevel | null,
  daysAbsent: number,
): GdptOutcome | null {
  if (daysAbsent > 45) return "o_lai_lop";
  if (!conduct || !learning) return null;
  if (conduct === "chua_dat") return "ren_luyen_he";
  if (learning === "chua_dat") return "kiem_tra_lai";
  return "len_lop";
}

// ── the API's shapes ──────────────────────────────────────────────────────────────────────
export interface GdptMarkRow {
  learnerId: string;
  name: string;
  tx: GdptMark[];
  gk: GdptMark | null;
  ck: GdptMark | null;
  comment: string | null;
  state: "draft" | "final" | null;
  /** score subjects: ĐTBmhk */
  avg: number | null;
  /** comment subjects: the semester's Đạt / Chưa đạt */
  pass: boolean | null;
  /** the year (ĐTBmcn or the second semester's result), when both semesters are set */
  year: GdptSubjectResult | null;
}
export interface GdptSemester {
  id: string;
  label: string;
  from: string;
  to: string;
}
export type GdptClassMarks =
  | { gdpt: false }
  | {
      gdpt: true;
      classId: string;
      subject: string;
      assess: GdptAssess;
      /** the regular assessments a semester needs (2–4) */
      txCount: number;
      semesters: GdptSemester[];
      semester: GdptSemester | null;
      rows: GdptMarkRow[];
      /** the coordinator or Subject Lead may change how the subject is assessed */
      canMode: boolean;
    };

// ── HB-2: the học bạ of a THCS / THPT learner for a school year ────────────────────────────
export interface HocBaSubject {
  subjectId: string;
  name: string;
  assess: GdptAssess;
  teacher: string | null;
  hk1: GdptSubjectResult | null;
  hk2: GdptSubjectResult | null;
  year: GdptSubjectResult | null;
  /** the subject teacher's comment of the last semester with one */
  comment: string | null;
}
export type HocBaIssue =
  | { code: "no_semesters" }
  | { code: "marks_missing"; subject: string; term: "hk1" | "hk2" }
  | { code: "not_final"; subject: string }
  | { code: "conduct_missing"; term: "hk1" | "hk2" | "year" }
  | { code: "comment_missing" };
export interface HocBa {
  learnerId: string;
  name: string;
  studentCode: string | null;
  dateOfBirth: string | null;
  school: string;
  programme: string;
  year: string;
  grade: string | null;
  homeroom: string | null;
  homeroomTeacher: string | null;
  subjects: HocBaSubject[];
  conduct: { hk1: GdptLevel | null; hk2: GdptLevel | null; year: GdptLevel | null };
  learning: { hk1: GdptLevel | null; hk2: GdptLevel | null; year: GdptLevel | null };
  title: GdptTitle | null;
  /** days absent in the year (with or without leave), from homeroom attendance */
  daysAbsent: number;
  /** OGC's proposal; the school's council decides */
  outcome: GdptOutcome | null;
  /** the homeroom teacher's comment for the year */
  comment: string | null;
  issues: HocBaIssue[];
}
export interface HocBaRow {
  learnerId: string;
  name: string;
  card: HocBa;
  state: "draft" | "released" | "changed";
  version: number | null;
  releasedAt: string | null;
}
export interface HocBaView {
  years: { id: string; label: string; programme: string }[];
  yearId: string | null;
  homerooms: { id: string; name: string }[];
  homeroomId: string | null;
  rows: HocBaRow[];
  /** the homeroom teacher, the coordinator, the academic manager */
  canComment: boolean;
  /** the principal's step: the school's administrator or the academic manager */
  canRelease: boolean;
}
export interface MyHocBa {
  learners: {
    id: string;
    name: string;
    cards: { id: string; year: string; programme: string; version: number; releasedAt: string }[];
  }[];
}
export type ReleasedHocBa = HocBa & { released: { version: number; releasedAt: string } };
