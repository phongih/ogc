// K12-4e: a school's fee schedule ("biểu phí") read from Excel / CSV in the browser.
// Two layouts are read:
//  - OGC's template: Nhóm | Nội dung thu | Số tiền | Đợt thu | Hạn nộp | Khối áp dụng | Tự chọn
//  - the finance office's template used by EduOS / iPortal (learned from EduOS's code, no data):
//    SPL1_Ma … | Nội dung thu | Số tiền | Hạn nộp | Ngày bắt đầu | Ngày kết thúc | … | Khối áp dụng
//    There is no "Đợt thu": the instalment is named from the start and end months ("08/2026–12/2026").
// The header row may sit under a title row ("BIỂU PHÍ NĂM HỌC: 2026-2027 - …").
import {
  SCHOOL_FEE_CATEGORIES,
  type SchoolFeeCategory,
  type SchoolFeeImportItem,
} from "@ogc/contracts";
import {
  bytesOf,
  ImportError,
  parseCsv,
  unzip,
  xlsxOf,
  xlsxTables,
} from "../features/studio/importKit";

const plain = (s: string) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const HEAD: Record<string, string[]> = {
  sp1: ["spl1_ma"],
  category: ["nhom", "nhom phi", "loai", "category"],
  name: ["noi dung thu", "ten khoan thu", "khoan thu", "name", "fee"],
  amount: ["so tien", "so tien (vnd)", "amount", "amount (vnd)"],
  period: ["dot thu", "dot", "instalment", "period"],
  due: ["han nop", "han dong", "due date", "due"],
  start: ["ngay bat dau"],
  end: ["ngay ket thuc"],
  grades: ["khoi ap dung", "khoi", "grades"],
  optional: ["tu chon", "khoan tu chon", "optional"],
};
type Col = keyof typeof HEAD;

/** EduOS / iPortal level-1 codes → OGC categories */
const SP1: Record<string, SchoolFeeCategory> = {
  SP1_001: "tuition",
  SP1_002: "boarding",
  SP1_003: "boarding",
  SP1_004: "other",
  SP1_005: "exam",
};
const CATEGORY_WORDS: [SchoolFeeCategory, string[]][] = [
  ["tuition", ["hoc phi", "tuition"]],
  ["enrolment", ["nhap hoc", "ghi danh", "enrolment", "enrollment", "registration"]],
  ["facilities", ["co so vat chat", "csvc", "facilities"]],
  ["bus", ["xe", "dua don", "bus"]],
  ["meal", ["an", "an uong", "an trua", "meal", "lunch"]],
  ["uniform", ["dong phuc", "uniform"]],
  ["activity", ["hoat dong", "ngoai khoa", "activit"]],
  ["exam", ["thi", "le phi thi", "exam"]],
  ["boarding", ["ban tru", "noi tru", "boarding"]],
  ["other", ["khac", "other"]],
];
function categoryOf(raw: string): SchoolFeeCategory | null {
  const s = plain(raw);
  if (!s) return null;
  if ((SCHOOL_FEE_CATEGORIES as readonly string[]).includes(s)) return s as SchoolFeeCategory;
  for (const [c, words] of CATEGORY_WORDS)
    if (words.some((w) => s === w || s.startsWith(`${w} `) || (w.length > 3 && s.includes(w))))
      return c;
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** an Excel serial day, "dd/mm/yyyy", "dd-mm-yyyy" or "yyyy-mm-dd" → "yyyy-mm-dd" */
export function dateOf(raw: string): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  let iso: string | null = null;
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000);
    iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  } else {
    let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
    if (m) iso = `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) iso = `${m[1]}-${m[2]}-${m[3]}`;
  }
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
/** "20.000.000", "20,000,000 ₫", 20000000 → 20000000 */
export function amountOf(raw: string): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?(e\+?\d+)?$/i.test(s)) return Math.round(Number(s));
  const digits = s.replace(/[^\d]/g, "");
  return digits ? Number(digits) : null;
}
const yes = (raw: string) =>
  ["co", "x", "yes", "y", "1", "true", "cho phep", "tu chon"].includes(plain(raw));

export interface FeeGrade {
  id: string;
  label: string;
  number: number;
}
export type FeeRowIssue =
  "no_name" | "bad_amount" | "no_period" | "bad_date" | "bad_category" | "unknown_grade";
export interface FeeRow {
  /** 1-based line in the sheet */
  line: number;
  item: SchoolFeeImportItem | null;
  /** what the file said, for the preview */
  name: string;
  grades: string;
  issues: FeeRowIssue[];
  unknownGrades: string[];
}
export interface FeeSheet {
  rows: FeeRow[];
  /** "2026-2027" if the title row names one */
  year: string | null;
  layout: "ogc" | "eduos";
}

/** grade numbers or labels ("6,7,8", "Lớp 6; Lớp 7", "MYP 1") → grade ids */
function gradesOf(raw: string, grades: FeeGrade[]): { ids: string[]; unknown: string[] } {
  const parts = String(raw ?? "")
    .split(/[,;|/\n]+/)
    .map((p) => p.trim().replace(/\.0+$/, ""))
    .filter(Boolean);
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const p of parts) {
    const g =
      grades.find((x) => plain(x.label) === plain(p)) ??
      (/^\d{1,2}$/.test(p) ? grades.find((x) => x.number === Number(p)) : undefined);
    if (g) {
      if (!ids.includes(g.id)) ids.push(g.id);
    } else unknown.push(p);
  }
  return { ids, unknown };
}

export function feeRowsOf(table: string[][], grades: FeeGrade[]): FeeSheet {
  const hIdx = table.findIndex(
    (r) =>
      r.some((c) => HEAD.name!.includes(plain(c))) &&
      r.some((c) => HEAD.amount!.includes(plain(c))),
  );
  if (hIdx < 0) throw new ImportError("no_header");
  const col: Partial<Record<Col, number>> = {};
  table[hIdx]!.forEach((h, i) => {
    const k = (Object.keys(HEAD) as Col[]).find((c) => HEAD[c]!.includes(plain(h)));
    if (k && col[k] === undefined) col[k] = i;
  });
  const title = table
    .slice(0, hIdx)
    .map((r) => r.join(" "))
    .join(" ");
  const year = /(\d{4})\s*-\s*(\d{4})/.exec(title);
  const layout = col.sp1 !== undefined ? "eduos" : "ogc";
  const rows: FeeRow[] = [];
  for (let r = hIdx + 1; r < table.length; r++) {
    const g = table[r] ?? [];
    const v = (k: Col) => (col[k] === undefined ? "" : String(g[col[k]!] ?? "").trim());
    if (!v("name") && !v("amount") && !v("sp1")) continue;
    const issues: FeeRowIssue[] = [];
    const name = v("name").replace(/\s+/g, " ").slice(0, 160);
    if (!name) issues.push("no_name");
    const amount = amountOf(v("amount"));
    if (amount === null || amount < 1000 || amount > 2_000_000_000) issues.push("bad_amount");
    const bySp1 = v("sp1") ? SP1[v("sp1").toUpperCase()] : undefined;
    const category =
      (bySp1 === "other" ? (categoryOf(name) ?? "other") : bySp1) ??
      categoryOf(v("category")) ??
      (v("category") || v("sp1") ? null : (categoryOf(name) ?? "other"));
    if (!category) issues.push("bad_category");
    const start = dateOf(v("start"));
    const end = dateOf(v("end"));
    let period = v("period").slice(0, 40);
    if (!period && start && end)
      period = `${start.slice(5, 7)}/${start.slice(0, 4)}–${end.slice(5, 7)}/${end.slice(0, 4)}`;
    if (!period) issues.push("no_period");
    const due = dateOf(v("due")) ?? (v("due") ? null : start);
    if (!due || (v("start") && !start) || (v("end") && !end)) issues.push("bad_date");
    const gr = gradesOf(v("grades"), grades);
    if (gr.unknown.length) issues.push("unknown_grade");
    rows.push({
      line: r + 1,
      name,
      grades: v("grades"),
      issues,
      unknownGrades: gr.unknown,
      item: issues.length
        ? null
        : {
            category: category!,
            name,
            amountVnd: amount!,
            period,
            dueDate: due!,
            optional: yes(v("optional")),
            gradeIds: gr.ids,
          },
    });
  }
  return { rows, year: year ? `${year[1]}-${year[2]}` : null, layout };
}

export async function feeSheetOfFile(file: File, grades: FeeGrade[]): Promise<FeeSheet> {
  if (file.size > 5 * 1024 * 1024) throw new ImportError("too_big");
  const ext = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (ext === "csv" || ext === "txt") {
    const t = new TextDecoder().decode(await bytesOf(file));
    return feeRowsOf(
      t.includes("\t") ? t.split(/\r?\n/).map((l) => l.split("\t")) : parseCsv(t),
      grades,
    );
  }
  if (ext === "xls") throw new ImportError("old_format");
  if (ext !== "xlsx") throw new ImportError("unsupported");
  const sheets = xlsxTables(await unzip(await bytesOf(file)), "Biểu phí");
  const sheet = sheets.find((s) => s.rows.some((r) => r.some(Boolean)));
  return feeRowsOf(sheet?.rows ?? [], grades);
}

export const FEE_TEMPLATE_HEAD = [
  "Nhóm",
  "Nội dung thu",
  "Số tiền",
  "Đợt thu",
  "Hạn nộp",
  "Khối áp dụng",
  "Tự chọn",
];
const CATEGORY_VI: Record<SchoolFeeCategory, string> = {
  tuition: "Học phí",
  enrolment: "Phí nhập học",
  facilities: "Cơ sở vật chất",
  bus: "Xe đưa đón",
  meal: "Ăn uống",
  uniform: "Đồng phục",
  activity: "Hoạt động",
  exam: "Thi cử",
  boarding: "Bán trú",
  other: "Khác",
};
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** OGC's template, filled with the given items (or two example rows) */
export function feeTemplate(
  title: string,
  items: (SchoolFeeImportItem & { gradeLabels?: string[] })[] | null,
): Uint8Array {
  const rows = items
    ? items.map((i) => [
        CATEGORY_VI[i.category],
        i.name,
        String(i.amountVnd),
        i.period,
        dmy(i.dueDate),
        (i.gradeLabels ?? []).join(", "),
        i.optional ? "Có" : "",
      ])
    : [
        ["Học phí", "Học phí học kỳ 1", "20000000", "Học kỳ 1", "10/08/2026", "6, 7, 8", ""],
        ["Xe đưa đón", "Xe đưa đón học kỳ 1", "4500000", "Học kỳ 1", "10/08/2026", "", "Có"],
      ];
  return xlsxOf([{ name: "Biểu phí", rows: [[title], FEE_TEMPLATE_HEAD, ...rows] }]);
}
