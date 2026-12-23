/*
 * R-2 (owner 22/12): import a class roster from Excel, CSV or a paste from Google Sheets. Read in
 * the browser — the file never leaves the device; only the resulting directory changes are queued,
 * one by one, on the same queue as the Classes page (so every check of the directory worker still
 * applies, in order). Guardian verification (D-14) and parent consent (ADR-050) stay manual.
 *
 * Columns by header (Vietnamese or English, any order): Học viên | Lớp | Email học viên |
 * Phụ huynh | Email phụ huynh | Giáo viên. Without a recognized header, that order is assumed.
 */
import type { MembersView } from "./client";
import {
  ImportError,
  bytesOf,
  parseCsv,
  unzip,
  xlsxOf,
  xlsxTables,
} from "../features/studio/importKit";

export const ROSTER_LEARNER_CAP = 15; // ADR-046 pilot bound, enforced again by the directory worker
// K12-1 (ADR-084): a school with the K-12 package passes its own cap (400), as the worker does
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();

type Col = "learner" | "class" | "learnerEmail" | "guardian" | "guardianEmail" | "teacher";
const HEADERS: [Col, RegExp][] = [
  [
    "learnerEmail",
    /^(email|e-mail|mail)\s*(hoc vien|hoc sinh|student|learner)|^(student|learner)\s*e-?mail$/,
  ],
  [
    "guardianEmail",
    /^(email|e-mail|mail)\s*(phu huynh|bo me|parent|guardian)|^(parent|guardian)\s*e-?mail$/,
  ],
  ["learner", /^(ten\s*)?(hoc vien|hoc sinh|student|learner|ho va ten|ho ten|ten)$/],
  ["class", /^(ten\s*)?(lop|lop hoc|class)$/],
  ["guardian", /^(ten\s*)?(phu huynh|bo me|parent|guardian)$/],
  ["teacher", /^(giao vien|teacher)$/],
];
const DEFAULT_ORDER: Col[] = [
  "learner",
  "class",
  "learnerEmail",
  "guardian",
  "guardianEmail",
  "teacher",
];

export interface RosterRow {
  line: number; // 1-based line in the sheet
  learner: string;
  cls: string;
  learnerEmail: string;
  guardian: string;
  guardianEmail: string;
  teacher: string;
}

/** Rows of cells → roster rows (header recognized or the default order). */
export function rowsOf(table: string[][]): RosterRow[] {
  const rows = table.map((r) => r.map((c) => (c ?? "").trim()));
  const first = rows.findIndex((r) => r.some(Boolean));
  if (first < 0) return [];
  const head = rows[first]!.map((c) => HEADERS.find(([, re]) => re.test(plain(c)))?.[0] ?? null);
  const known =
    head.filter(Boolean).length >= 2 && head.includes("learner") && head.includes("class");
  const cols: (Col | null)[] = known ? head : DEFAULT_ORDER;
  const out: RosterRow[] = [];
  for (let i = known ? first + 1 : first; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r.some(Boolean)) continue;
    const get = (c: Col) => {
      const j = cols.indexOf(c);
      return j >= 0 ? (r[j] ?? "").trim() : "";
    };
    out.push({
      line: i + 1,
      learner: get("learner").replace(/\s+/g, " "),
      cls: get("class").replace(/\s+/g, " "),
      learnerEmail: get("learnerEmail").toLowerCase(),
      guardian: get("guardian").replace(/\s+/g, " "),
      guardianEmail: get("guardianEmail").toLowerCase(),
      teacher: get("teacher"),
    });
  }
  return out;
}

/** A paste from Google Sheets / Excel (tabs) or CSV text. */
export function rowsOfPaste(text: string): RosterRow[] {
  const t = text.replace(/\r\n?/g, "\n");
  return rowsOf(t.includes("\t") ? t.split("\n").map((l) => l.split("\t")) : parseCsv(t));
}

export async function rowsOfFile(file: File): Promise<RosterRow[]> {
  if (file.size > 2 * 1024 * 1024) throw new ImportError("too_big");
  const ext = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (ext === "csv" || ext === "txt")
    return rowsOfPaste(new TextDecoder().decode(await bytesOf(file)));
  if (ext === "xls") throw new ImportError("old_format");
  if (ext !== "xlsx") throw new ImportError("unsupported");
  const sheets = xlsxTables(await unzip(await bytesOf(file)), "Roster");
  return rowsOf(sheets.find((s) => s.rows.some((r) => r.some(Boolean)))?.rows ?? []);
}

export type RowIssue =
  | "no_name"
  | "no_class"
  | "bad_email"
  | "bad_parent_email"
  | "email_in_use"
  | "duplicate"
  | "already_in_class"
  | "learner_cap";
export type RowNote =
  | "new_learner"
  | "existing_learner"
  | "new_class"
  | "parent_no_email"
  | "parent_exists"
  | "new_parent"
  | "teacher_unknown";

export interface PlannedRow extends RosterRow {
  skip: RowIssue | null;
  notes: RowNote[];
  learnerId: string | null; // an existing learner it matched
  classId: string | null; // an existing class it matched
}

export interface Plan {
  rows: PlannedRow[];
  newClasses: { name: string; teacher: string | null }[];
  newLearners: number;
  newParents: number;
}

/** What importing these rows would do, without doing anything. */
export function planRoster(input: RosterRow[], v: MembersView, cap = ROSTER_LEARNER_CAP): Plan {
  const learners = v.members.filter((m) => m.role === "learner");
  const teachers = v.members.filter((m) => m.role === "teacher");
  const byEmail = new Map(v.members.filter((m) => m.email).map((m) => [m.email!.toLowerCase(), m]));
  const classByName = new Map(v.classes.map((k) => [plain(k.name), k]));
  let room = cap - learners.length;
  const seen = new Set<string>();
  const newByName = new Map<string, string>(); // plain learner name → first line, for repeat rows in other classes
  const emails = new Map<string, number>();
  const parentEmails = new Set<string>();
  const newClasses = new Map<string, { name: string; teacher: string | null }>();
  let newLearners = 0;
  const rows = input.map((r): PlannedRow => {
    const out: PlannedRow = { ...r, skip: null, notes: [], learnerId: null, classId: null };
    const fail = (x: RowIssue) => ((out.skip = x), out);
    if (!r.learner) return fail("no_name");
    if (!r.cls) return fail("no_class");
    if (r.learnerEmail && !EMAIL.test(r.learnerEmail)) return fail("bad_email");
    if (r.guardianEmail && !EMAIL.test(r.guardianEmail)) return fail("bad_parent_email");
    const key = `${plain(r.learner)}|${plain(r.cls)}`;
    if (seen.has(key)) return fail("duplicate");
    seen.add(key);
    // the learner: by e-mail, else by name (a single match), else new
    const byMail = r.learnerEmail ? byEmail.get(r.learnerEmail) : undefined;
    if (byMail && byMail.role !== "learner") return fail("email_in_use");
    const sameName = learners.filter((l) => plain(l.name) === plain(r.learner));
    const match = byMail ?? (sameName.length === 1 ? sameName[0] : undefined);
    const k = classByName.get(plain(r.cls));
    if (match) {
      out.learnerId = match.id;
      out.notes.push("existing_learner");
      if (k && k.learners.includes(match.id)) return fail("already_in_class");
    } else if (!newByName.has(plain(r.learner))) {
      if (r.learnerEmail) {
        const n = (emails.get(r.learnerEmail) ?? 0) + 1;
        emails.set(r.learnerEmail, n);
        if (n > 1) return fail("email_in_use");
      }
      if (room <= 0) return fail("learner_cap");
      room--;
      newLearners++;
      newByName.set(plain(r.learner), String(r.line));
      out.notes.push("new_learner");
    } else out.notes.push("new_learner");
    if (k) out.classId = k.id;
    else {
      out.notes.push("new_class");
      if (!newClasses.has(plain(r.cls))) {
        const t = r.teacher ? teachers.find((x) => plain(x.name) === plain(r.teacher)) : undefined;
        newClasses.set(plain(r.cls), { name: r.cls, teacher: t?.id ?? null });
        if (r.teacher && !t) out.notes.push("teacher_unknown");
      }
    }
    if (r.guardian || r.guardianEmail) {
      if (!r.guardianEmail) out.notes.push("parent_no_email");
      else if (byEmail.has(r.guardianEmail)) out.notes.push("parent_exists");
      else {
        out.notes.push("new_parent");
        parentEmails.add(r.guardianEmail);
      }
    }
    return out;
  });
  return { rows, newClasses: [...newClasses.values()], newLearners, newParents: parentEmails.size };
}

export type Queue = (kind: string, payload: Record<string, unknown>) => Promise<{ id?: string }>;
export interface RunStep {
  what: "class" | "learner" | "enrol" | "parent";
  label: string;
  ok: boolean;
  error?: string;
}

/**
 * Queue the plan in dependency order (classes, learners, enrolments, parents). The worker applies
 * requests in the order they were queued, so a class or learner exists before it is used.
 */
export async function runPlan(
  plan: Plan,
  center: string,
  queue: Queue,
  onStep: (s: RunStep) => void,
) {
  const errorOf = (e: unknown) => {
    const b = (e as { body?: { error?: string } })?.body;
    return b?.error ?? (e instanceof Error ? e.message : "error");
  };
  const step = async (
    what: RunStep["what"],
    label: string,
    kind: string,
    payload: Record<string, unknown>,
  ) => {
    try {
      const r = await queue(kind, payload);
      onStep({ what, label, ok: true });
      return r.id ?? null;
    } catch (e) {
      onStep({ what, label, ok: false, error: errorOf(e) });
      return null;
    }
  };
  const classIds = new Map<string, string>();
  for (const c of plan.newClasses) {
    const id = await step("class", c.name, "add_class", {
      name: c.name,
      center,
      ...(c.teacher ? { teacher: c.teacher } : {}),
    });
    if (id) classIds.set(plain(c.name), id);
  }
  const ok = plan.rows.filter((r) => !r.skip);
  const learnerIds = new Map<string, string>();
  for (const r of ok) {
    if (r.learnerId || learnerIds.has(plain(r.learner))) continue;
    const id = await step("learner", r.learner, "add_person", {
      role: "learner",
      name: r.learner,
      ...(r.learnerEmail ? { email: r.learnerEmail } : {}),
    });
    if (id) learnerIds.set(plain(r.learner), id);
  }
  const parents = new Map<string, { name: string; learners: string[] }>();
  for (const r of ok) {
    const learner = r.learnerId ?? learnerIds.get(plain(r.learner));
    const cls = r.classId ?? classIds.get(plain(r.cls));
    if (learner && cls)
      await step("enrol", `${r.learner} → ${r.cls}`, "add_to_class", { class: cls, learner });
    if (learner && r.notes.includes("new_parent")) {
      const p = parents.get(r.guardianEmail) ?? {
        name: r.guardian || r.guardianEmail,
        learners: [],
      };
      if (!p.learners.includes(learner)) p.learners.push(learner);
      parents.set(r.guardianEmail, p);
    }
  }
  for (const [email, p] of parents)
    await step("parent", p.name, "add_person", {
      role: "guardian",
      name: p.name,
      email,
      learners: p.learners,
    });
}

export const rosterTemplate = () =>
  xlsxOf([
    {
      name: "Danh sách lớp",
      rows: [
        ["Học viên", "Lớp", "Email học viên", "Phụ huynh", "Email phụ huynh", "Giáo viên"],
        ["Nguyễn Minh An", "Starters A1", "", "Nguyễn Thu Hà", "thuha@example.com", ""],
        ["Trần Gia Huy", "Starters A1", "", "Trần Văn Nam", "vannam@example.com", ""],
        ["Lê Bảo Anh", "Movers A2", "baoanh@example.com", "", "", ""],
      ],
    },
  ]);
