// K12-2a (ADR-088): reading a timetable pasted from Excel / Google Sheets or uploaded as .xlsx/.csv.
// One row per lesson: Class | Day | Period | Room (room optional). A header row is skipped.
// Day: a number (weekday 1 = Monday, or the day of a rotation), "Thứ 2"…"Thứ 7", "CN",
// "Mon"…"Sun", "Day 3" / "Ngày 3".
import type { TimetableCycle, TimetableImportRow } from "@ogc/contracts";
import {
  bytesOf,
  ImportError,
  parseCsv,
  unzip,
  xlsxOf,
  xlsxTables,
} from "../features/studio/importKit";

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .trim()
    .toLowerCase();

const EN = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** the day of a slot, or null */
export function parseDay(raw: string, cycle: TimetableCycle): number | null {
  const s = plain(raw).replace(/\s+/g, " ");
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) return Number(s) || null;
  const thu = /^(?:thu|t)\s?([2-7])$/.exec(s);
  if (thu && cycle === "weekly") return Number(thu[1]) - 1;
  if (/^(cn|chu nhat)$/.test(s) && cycle === "weekly") return 7;
  const en = EN.findIndex((d) => s.startsWith(d));
  if (en >= 0 && cycle === "weekly") return en + 1;
  const day = /^(?:day|ngay|d)\s?(\d{1,2})$/.exec(s);
  if (day) return Number(day[1]) || null;
  return null;
}

export interface ParsedRows {
  rows: TimetableImportRow[];
  /** 1-based line numbers that could not be read */
  unread: number[];
}

export function rowsOfTable(table: string[][], cycle: TimetableCycle): ParsedRows {
  const lines = table.filter((r) => r.some((c) => (c ?? "").trim()));
  const head = lines[0]?.map((c) => plain(c ?? "")) ?? [];
  const hasHeader =
    head.length > 0 &&
    /^(lop|class)/.test(head[0] ?? "") &&
    parseDay(lines[0]?.[1] ?? "", cycle) === null;
  const body = hasHeader ? lines.slice(1) : lines;
  const rows: TimetableImportRow[] = [];
  const unread: number[] = [];
  body.forEach((r, i) => {
    const cls = (r[0] ?? "").trim();
    const day = parseDay(r[1] ?? "", cycle);
    const period = (r[2] ?? "").trim();
    const room = (r[3] ?? "").trim();
    if (!cls || !day || !period) unread.push(i + 1);
    else rows.push({ class: cls, day, period, room: room || null });
  });
  return { rows, unread };
}

export function rowsOfPaste(text: string, cycle: TimetableCycle): ParsedRows {
  const t = text.replace(/\r\n?/g, "\n");
  return rowsOfTable(
    t.includes("\t") ? t.split("\n").map((l) => l.split("\t")) : parseCsv(t),
    cycle,
  );
}

export async function rowsOfFile(file: File, cycle: TimetableCycle): Promise<ParsedRows> {
  if (file.size > 2 * 1024 * 1024) throw new ImportError("too_big");
  const ext = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (ext === "csv" || ext === "txt")
    return rowsOfPaste(new TextDecoder().decode(await bytesOf(file)), cycle);
  if (ext === "xls") throw new ImportError("old_format");
  if (ext !== "xlsx") throw new ImportError("unsupported");
  const sheets = xlsxTables(await unzip(await bytesOf(file)), "TKB");
  return rowsOfTable(sheets.find((s) => s.rows.some((r) => r.some(Boolean)))?.rows ?? [], cycle);
}

export const timetableTemplate = (cycle: TimetableCycle) =>
  xlsxOf([
    {
      name: "TKB",
      rows:
        cycle === "weekly"
          ? [
              ["Lớp", "Ngày", "Tiết", "Phòng"],
              ["6A1 Toán", "Thứ 2", "Tiết 1", "P.201"],
              ["6A1 Ngữ văn", "Thứ 2", "Tiết 2", "P.201"],
              ["6A2 Toán", "Thứ 3", "Tiết 1", ""],
            ]
          : [
              ["Class", "Day", "Period", "Room"],
              ["MYP 1 Mathematics", "Day 1", "P1", "R.101"],
              ["MYP 1 Sciences", "Day 1", "P2", "Lab 1"],
              ["MYP 1 Mathematics", "Day 4", "P3", ""],
            ],
    },
  ]);

// ── a bell schedule pasted as lines: "Tiết 1 08:15 09:00", "Break, 09:45, 10:00", "Lunch 12:15–13:00 break"
const TIME = /(\d{1,2})\s*[:h.]\s*(\d{2})\s*(am|pm|sa|ch)?/gi;
const BREAK = /\b(break|lunch|recess)\b|nghỉ|ra chơi|ăn trưa|giải lao/i;
export interface BellRow {
  label: string;
  startsAt: string;
  endsAt: string;
  kind: "lesson" | "break";
}
/** The number of a period's name ("Tiết 3", "Tiết 3 (Break)", "Period 3", "P3"), if any. */
export function periodNumber(label: string): number | null {
  const m = /(\d{1,2})\s*$/.exec(label.trim()) ?? /^\D*(\d{1,2})\b/.exec(label.trim());
  return m ? Number(m[1]) : null;
}

export function bellRowsOfText(text: string): { rows: BellRow[]; unread: number[] } {
  const rows: BellRow[] = [];
  const unread: number[] = [];
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line, i) => {
      const times = [...line.matchAll(TIME)].map((m) => {
        let h = Number(m[1]);
        const min = Number(m[2]);
        const ap = (m[3] ?? "").toLowerCase();
        if ((ap === "pm" || ap === "ch") && h < 12) h += 12;
        if ((ap === "am" || ap === "sa") && h === 12) h = 0;
        return h <= 23 && min <= 59
          ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`
          : null;
      });
      const first = line.search(TIME);
      if (times.length < 2 || !times[0] || !times[1] || times[1] <= times[0]) {
        unread.push(i + 1);
        return;
      }
      const label = line
        .slice(0, first)
        .replace(/[\t,;|–—-]+\s*$/g, "")
        .trim()
        .slice(0, 30);
      rows.push({
        label: label || `Tiết ${rows.filter((r) => r.kind === "lesson").length + 1}`,
        startsAt: times[0],
        endsAt: times[1],
        kind: BREAK.test(line) ? "break" : "lesson",
      });
    });
  return { rows, unread };
}
