/*
 * Import a teacher's lesson files into a course (owner 20/12): Word (.docx), Excel (.xlsx), CSV
 * and PowerPoint (.pptx). Read in the browser — the file never leaves the device; only the
 * resulting draft is saved. Simple conventions, with templates to download:
 *  - Word: Heading 1 (or a line "Bài 1…", "Lesson 1…", "Unit 1…") starts a lesson; Heading 2
 *    is a heading block; groups separated by an empty line are read as vocabulary ("word -
 *    meaning - example" lines), a multiple-choice question (the right answer starts with *),
 *    or text; a table is a vocabulary list (word | meaning | example).
 *  - Excel / CSV: columns by header — Bài | Từ | Nghĩa | Ví dụ for vocabulary, Bài | Câu hỏi |
 *    A | B | C | D | Đáp án for questions; one sheet per kind or per lesson.
 *  - PowerPoint: each slide is a reading page (title + text); a slide titled "Bài 1…" starts a
 *    lesson.
 * Pictures are not imported in this first round (counted, so the teacher knows).
 */
import {
  AUTHORING_LIMITS,
  type CourseBlock,
  type CourseLesson,
  type PracticeQuestion,
  type VocabCard,
} from "@ogc/contracts";
import { newId, parseQuestions, parseText, parseVocab } from "./courseWizardKit";

export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
export const IMPORT_ACCEPT = ".docx,.xlsx,.csv,.pptx";

export class ImportError extends Error {}

export interface ImportResult {
  lessons: CourseLesson[];
  images: number;
  truncated: boolean;
  skipped: number; // lines or rows that could not be read as vocabulary or a question
}

// ── zip ─────────────────────────────────────────────────────────────────────────────────────

const dec = new TextDecoder();
const enc = new TextEncoder();

async function inflateRaw(b: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const w = ds.writable.getWriter();
  void w.write(b as unknown as BufferSource);
  void w.close();
  const r = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    parts.push(value);
    n += value.length;
    if (n > 60 * 1024 * 1024) throw new ImportError("too_big");
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The text entries (.xml, .rels) of a zip file. */
export async function unzip(
  data: ArrayBuffer,
  want: (name: string) => boolean = (n) => /\.(xml|rels)$/.test(n),
): Promise<Map<string, string>> {
  const u8 = new Uint8Array(data);
  const v = new DataView(data);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      e = i;
      break;
    }
  if (e < 0) throw new ImportError("not_zip");
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const out = new Map<string, string>();
  for (let k = 0; k < count; k++) {
    if (p + 46 > u8.length || v.getUint32(p, true) !== 0x02014b50) throw new ImportError("not_zip");
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = u8.subarray(start, start + csize);
    if (method === 0) out.set(name, dec.decode(raw));
    else if (method === 8) out.set(name, dec.decode(await inflateRaw(raw)));
  }
  return out;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A zip of text files, stored (no compression): for the templates. */
export function zip(files: [string, string][]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const d = enc.encode(text);
    const crc = crc32(d);
    const l = new Uint8Array(30 + n.length + d.length);
    const lv = new DataView(l.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(12, 0x21, true); // 1980-01-01
    lv.setUint32(14, crc, true);
    lv.setUint32(18, d.length, true);
    lv.setUint32(22, d.length, true);
    lv.setUint16(26, n.length, true);
    l.set(n, 30);
    l.set(d, 30 + n.length);
    const c = new Uint8Array(46 + n.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, d.length, true);
    cv.setUint32(24, d.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    c.set(n, 46);
    locals.push(l);
    centrals.push(c);
    offset += l.length;
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = new Uint8Array(offset + cdSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

// ── from file contents to lessons ──────────────────────────────────────────────────────────

type Seg =
  | { k: "lesson"; title: string }
  | { k: "heading"; text: string }
  | { k: "text"; text: string }
  | { k: "card"; card: VocabCard }
  | { k: "q"; q: PracticeQuestion }
  | { k: "page"; heading: string; body: string };

const LESSON_LINE = /^(bài|lesson|unit|chủ đề|topic)\s*\d+\b/i;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const card = (word: string, meaning: string, example = ""): VocabCard => ({
  word: clip(word.trim(), 60),
  meaning: clip(meaning.trim(), AUTHORING_LIMITS.shortText),
  example: clip(example.trim(), AUTHORING_LIMITS.shortText),
  translation: "",
  imageUrl: "",
});

/** One group of lines (no empty line inside): a question, vocabulary, or text. */
function readGroup(lines: string[], out: Seg[], stats: { skipped: number }) {
  const text = lines.join("\n");
  if (
    lines.length >= 3 &&
    lines.some((l, i) => i > 0 && (/^\s*([A-Fa-f][.)]\s+)?\*/.test(l) || /\(x\)\s*$/i.test(l)))
  ) {
    const q = parseQuestions(text);
    if (q.questions.length) return void q.questions.forEach((x) => out.push({ k: "q", q: x }));
    stats.skipped++;
  }
  if (lines.length >= 2) {
    const v = parseVocab(text);
    if (
      v.skipped === 0 &&
      v.cards.length === lines.length &&
      v.cards.every((c) => c.word.length <= 40 && !/[.?!]$/.test(c.word))
    )
      return void v.cards.forEach((c) => out.push({ k: "card", card: c }));
  }
  out.push({ k: "text", text });
}

/** Lines with empty lines between groups → segments. */
function readLines(lines: string[], out: Seg[], stats: { skipped: number }) {
  let g: string[] = [];
  const flush = () => {
    if (g.length) readGroup(g, out, stats);
    g = [];
  };
  for (const l of lines) {
    if (l.trim()) g.push(l.trim());
    else flush();
  }
  flush();
}

/** Segments → lessons of blocks, within the authoring limits. */
function toLessons(segs: Seg[], fallbackTitle: string, images: number): ImportResult {
  const lessons: CourseLesson[] = [];
  let truncated = false;
  let cur: CourseLesson | null = null;
  let full = false;
  const open = (title: string) => {
    if (lessons.length >= AUTHORING_LIMITS.lessons) {
      truncated = full = true;
      cur = null;
      return;
    }
    cur = {
      id: newId("l"),
      title: clip(title.trim() || fallbackTitle, AUTHORING_LIMITS.title),
      blocks: [],
    };
    lessons.push(cur);
  };
  const push = (b: CourseBlock) => {
    if (full) return;
    if (!cur) open(fallbackTitle);
    const l = cur as CourseLesson | null;
    if (!l) return;
    if (l.blocks.length >= AUTHORING_LIMITS.blocksPerLesson) truncated = true;
    else l.blocks.push(b);
  };
  let i = 0;
  while (i < segs.length) {
    const s = segs[i]!;
    if (s.k === "lesson") {
      open(s.title);
      i++;
    } else if (s.k === "heading") {
      push({
        id: newId("heading"),
        kind: "heading",
        text: clip(s.text, AUTHORING_LIMITS.shortText),
      });
      i++;
    } else if (s.k === "text") {
      const run: string[] = [];
      while (i < segs.length && segs[i]!.k === "text")
        run.push((segs[i++] as { text: string }).text);
      for (const text of parseText(run.join("\n\n")))
        push({ id: newId("text"), kind: "text", text });
    } else if (s.k === "card") {
      const run: VocabCard[] = [];
      while (i < segs.length && segs[i]!.k === "card")
        run.push((segs[i++] as { card: VocabCard }).card);
      for (let j = 0; j < run.length; j += AUTHORING_LIMITS.deckCards)
        push({
          id: newId("vocab"),
          kind: "vocab",
          title: "",
          cards: run.slice(j, j + AUTHORING_LIMITS.deckCards),
        });
    } else if (s.k === "q") {
      const run: PracticeQuestion[] = [];
      while (i < segs.length && segs[i]!.k === "q")
        run.push((segs[i++] as { q: PracticeQuestion }).q);
      for (let j = 0; j < run.length; j += AUTHORING_LIMITS.practiceQuestions)
        push({
          id: newId("practice"),
          kind: "practice",
          title: "",
          questions: run.slice(j, j + AUTHORING_LIMITS.practiceQuestions),
        });
    } else {
      const run: { heading: string; body: string }[] = [];
      while (i < segs.length && segs[i]!.k === "page") {
        const pg = segs[i++] as { heading: string; body: string };
        run.push({
          heading: clip(pg.heading, AUTHORING_LIMITS.shortText),
          body: clip(pg.body || pg.heading, AUTHORING_LIMITS.longText),
        });
      }
      for (let j = 0; j < run.length; j += AUTHORING_LIMITS.bookPages)
        push({
          id: newId("book_page"),
          kind: "book_page",
          title: "",
          pages: run.slice(j, j + AUTHORING_LIMITS.bookPages),
        });
    }
  }
  return {
    lessons: lessons.filter((l) => l.blocks.length || lessons.length === 1),
    images,
    truncated,
    skipped: 0,
  };
}

const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const all = (n: Document | Element, tag: string) => Array.from(n.getElementsByTagName(tag));

/** Word: paragraphs (with their style) and tables. */
export function fromDocx(files: Map<string, string>, title: string): ImportResult {
  const doc = files.get("word/document.xml");
  if (!doc) throw new ImportError("not_docx");
  const body = all(xml(doc), "w:body")[0];
  if (!body) throw new ImportError("not_docx");
  // style ids are localized (a Vietnamese Word may call Heading 1 "u1"); their names are not
  const styleName = new Map(
    all(xml(files.get("word/styles.xml") ?? '<w:styles xmlns:w="w"/>'), "w:style").map((s) => [
      s.getAttribute("w:styleId") ?? "",
      all(s, "w:name")[0]?.getAttribute("w:val") ?? "",
    ]),
  );
  const segs: Seg[] = [];
  const stats = { skipped: 0 };
  let lines: string[] = [];
  const flush = () => {
    readLines(lines, segs, stats);
    lines = [];
  };
  const textOf = (p: Element) => {
    let s = "";
    for (const n of all(p, "*")) {
      if (n.tagName === "w:t") s += n.textContent ?? "";
      else if (n.tagName === "w:tab") s += "\t";
      else if (n.tagName === "w:br") s += "\n";
    }
    return s;
  };
  let images = 0;
  for (const el of Array.from(body.children)) {
    images += all(el, "w:drawing").length + all(el, "w:pict").length;
    if (el.tagName === "w:p") {
      const id = all(el, "w:pStyle")[0]?.getAttribute("w:val") ?? "";
      const style = styleName.get(id) || id;
      const t = textOf(el).trim();
      if (
        /^(heading ?1|title|tiêu ?đề ?1)$/i.test(style) ||
        (t && t.length <= 80 && LESSON_LINE.test(t) && !/^heading ?[2-9]$/i.test(style))
      ) {
        flush();
        if (t) segs.push({ k: "lesson", title: t });
      } else if (/^(heading ?[2-6]|subtitle)$/i.test(style)) {
        flush();
        if (t) segs.push({ k: "heading", text: t });
      } else lines.push(...(t ? t.split("\n") : [""]));
    } else if (el.tagName === "w:tbl") {
      flush();
      for (const [ri, tr] of all(el, "w:tr").entries()) {
        const cells = all(tr, "w:tc").map((tc) => all(tc, "w:p").map(textOf).join(" ").trim());
        if (ri === 0 && /^(từ|word|từ vựng|vocabulary|term)$/i.test(cells[0] ?? "")) continue;
        if (cells[0] && cells[1])
          segs.push({ k: "card", card: card(cells[0], cells[1], cells[2] ?? "") });
        else if (cells.some(Boolean)) stats.skipped++;
      }
    }
  }
  flush();
  return { ...toLessons(segs, title, images), skipped: stats.skipped };
}

/** A table (header row first) → segments by its columns. */
function fromTable(
  rows: string[][],
  sheet: string,
  byLesson: Map<string, Seg[]>,
  order: string[],
  stats: { skipped: number },
) {
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const lessonC = col(/^(bài|bài học|lesson|unit|chủ đề|topic)$/);
  const questionC = col(/^(câu hỏi|question)$/);
  const answerC = col(/^(đáp án|đáp án đúng|answer|correct|key)$/);
  const optionCs = head
    .map((h, i) =>
      /^(([a-f])|đáp án [a-f]|option ?[a-f1-6]|lựa chọn ?[a-f1-6])$/.test(h) ? i : -1,
    )
    .filter((i) => i >= 0);
  let wordC = col(/^(từ|từ vựng|word|vocabulary|term)$/);
  let meaningC = col(/^(nghĩa|meaning|definition|dịch|translation)$/);
  const exampleC = col(/^(ví dụ|example|câu ví dụ)$/);
  let body = rows.slice(1);
  if (questionC < 0 && (wordC < 0 || meaningC < 0)) {
    // no header row: the first two columns are word and meaning
    wordC = 0;
    meaningC = 1;
    body = rows;
  }
  for (const r of body) {
    if (!r.some((x) => x.trim())) continue;
    const lesson = (lessonC >= 0 ? r[lessonC]?.trim() : "") || sheet;
    if (!byLesson.has(lesson)) {
      byLesson.set(lesson, []);
      order.push(lesson);
    }
    const into = byLesson.get(lesson)!;
    if (questionC >= 0) {
      const options = optionCs.map((i) => (r[i] ?? "").trim()).filter(Boolean);
      const key = (answerC >= 0 ? (r[answerC] ?? "") : "").trim();
      let correct = /^[a-f]$/i.test(key)
        ? key.toLowerCase().charCodeAt(0) - 97
        : options.findIndex((o) => o === key);
      if (/^[1-6]$/.test(key)) correct = Number(key) - 1;
      const q = (r[questionC] ?? "").trim();
      if (
        q &&
        options.length >= AUTHORING_LIMITS.optionsMin &&
        options.length <= AUTHORING_LIMITS.optionsMax &&
        correct >= 0 &&
        correct < options.length
      )
        into.push({
          k: "q",
          q: {
            question: clip(q, AUTHORING_LIMITS.shortText),
            options: options.map((o) => clip(o, AUTHORING_LIMITS.shortText)),
            correct,
          },
        });
      else stats.skipped++;
    } else {
      const w = (r[wordC] ?? "").trim();
      const m = (r[meaningC] ?? "").trim();
      if (w && m)
        into.push({ k: "card", card: card(w, m, exampleC >= 0 ? (r[exampleC] ?? "") : "") });
      else stats.skipped++;
    }
  }
}

function lessonsFromTables(
  tables: { name: string; rows: string[][] }[],
  title: string,
): ImportResult {
  const byLesson = new Map<string, Seg[]>();
  const order: string[] = [];
  const stats = { skipped: 0 };
  for (const t of tables) fromTable(t.rows, t.name, byLesson, order, stats);
  const segs: Seg[] = [];
  for (const name of order) {
    segs.push({ k: "lesson", title: name || title });
    // vocabulary before questions within a lesson
    segs.push(
      ...byLesson.get(name)!.filter((s) => s.k === "card"),
      ...byLesson.get(name)!.filter((s) => s.k === "q"),
    );
  }
  return { ...toLessons(segs, title, 0), skipped: stats.skipped };
}

const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? "A") n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Excel: every sheet's rows, by the sheet names. */
export function fromXlsx(files: Map<string, string>, title: string): ImportResult {
  return lessonsFromTables(xlsxTables(files, title), title);
}

/** The sheets of an unzipped .xlsx as rows of cell text (also used by the roster import, R-2). */
export function xlsxTables(
  files: Map<string, string>,
  title: string,
): { name: string; rows: string[][] }[] {
  const wb = files.get("xl/workbook.xml");
  if (!wb) throw new ImportError("not_xlsx");
  const shared = all(xml(files.get("xl/sharedStrings.xml") ?? "<sst/>"), "si").map((si) =>
    all(si, "t")
      .map((t) => t.textContent ?? "")
      .join(""),
  );
  const rels = new Map(
    all(xml(files.get("xl/_rels/workbook.xml.rels") ?? "<Relationships/>"), "Relationship").map(
      (r) => [r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? ""],
    ),
  );
  const tables: { name: string; rows: string[][] }[] = [];
  for (const s of all(xml(wb), "sheet")) {
    const target = rels.get(s.getAttribute("r:id") ?? "") ?? "";
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const sheet = files.get(path);
    if (!sheet) continue;
    const rows: string[][] = [];
    for (const row of all(xml(sheet), "row")) {
      const r: string[] = [];
      for (const c of all(row, "c")) {
        const t = c.getAttribute("t");
        const v = all(c, "v")[0]?.textContent ?? "";
        const val =
          t === "s"
            ? (shared[Number(v)] ?? "")
            : t === "inlineStr"
              ? all(c, "t")
                  .map((x) => x.textContent ?? "")
                  .join("")
              : v;
        r[colIndex(c.getAttribute("r") ?? "")] = val;
      }
      rows.push(Array.from(r, (x) => x ?? ""));
    }
    tables.push({ name: s.getAttribute("name") ?? title, rows });
  }
  return tables;
}

/** CSV (comma or semicolon, quotes allowed). */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, "");
  const sep =
    (t.split("\n")[0] ?? "").split(";").length > (t.split("\n")[0] ?? "").split(",").length
      ? ";"
      : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
export const fromCsv = (text: string, title: string) =>
  lessonsFromTables([{ name: title, rows: parseCsv(text) }], title);

/** PowerPoint: one reading page per slide; a slide titled "Bài 1…" starts a lesson. */
export function fromPptx(files: Map<string, string>, title: string): ImportResult {
  const slides = [...files.keys()]
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  if (!slides.length) throw new ImportError("not_pptx");
  const segs: Seg[] = [];
  let images = 0;
  for (const name of slides) {
    const d = xml(files.get(name)!);
    images += all(d, "p:pic").length;
    let heading = "";
    const body: string[] = [];
    for (const sp of all(d, "p:sp")) {
      const type = all(sp, "p:ph")[0]?.getAttribute("type") ?? "";
      const text = all(sp, "a:p")
        .map((p) =>
          all(p, "a:t")
            .map((t) => t.textContent ?? "")
            .join(""),
        )
        .filter((x) => x.trim())
        .join("\n");
      if (!text) continue;
      if (!heading && (type === "title" || type === "ctrTitle")) heading = text.replace(/\n/g, " ");
      else body.push(text);
    }
    if (heading && LESSON_LINE.test(heading)) {
      segs.push({ k: "lesson", title: heading });
      if (body.length) segs.push({ k: "text", text: body.join("\n\n") });
    } else if (heading || body.length) segs.push({ k: "page", heading, body: body.join("\n\n") });
  }
  return toLessons(segs, title, images);
}

/** The file's bytes (FileReader where Blob.arrayBuffer is missing, as in older browsers). */
export function bytesOf(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(new ImportError("not_zip"));
    r.readAsArrayBuffer(file);
  });
}

/** Any supported file → lessons. */
export async function importFile(file: File): Promise<ImportResult> {
  if (file.size > MAX_IMPORT_BYTES) throw new ImportError("too_big");
  const title =
    file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .trim() || "Imported";
  const ext = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (ext === "csv") return fromCsv(dec.decode(await bytesOf(file)), title);
  if (ext === "doc" || ext === "xls" || ext === "ppt") throw new ImportError("old_format");
  if (!["docx", "xlsx", "pptx"].includes(ext)) throw new ImportError("unsupported");
  const files = await unzip(await bytesOf(file));
  return ext === "docx"
    ? fromDocx(files, title)
    : ext === "xlsx"
      ? fromXlsx(files, title)
      : fromPptx(files, title);
}

// ── templates ───────────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function docxTemplate(): Uint8Array {
  const p = (text: string, style?: string) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${text ? `<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r>` : ""}</w:p>`;
  const lines: [string, string?][] = [
    ["Bài 1: Greetings", "Heading1"],
    ["Vocabulary", "Heading2"],
    ["hello - xin chào - Hello, I am Lan."],
    ["goodbye - tạm biệt - Goodbye, see you tomorrow."],
    ["thank you - cảm ơn"],
    [""],
    ["Practice", "Heading2"],
    ["How do you greet a friend in the morning?"],
    ["*Good morning!"],
    ["Good night!"],
    ["Goodbye!"],
    [""],
    ["What do you say when you leave?"],
    ["Hello!"],
    ["*Goodbye!"],
    [""],
    ["Reading", "Heading2"],
    ["Lan meets her friend Minh at school. They say hello and talk about the weekend."],
    ["Bài 2: My family", "Heading1"],
    ["mother - mẹ"],
    ["father - bố"],
  ];
  const body = lines.map(([t, s]) => p(t, s)).join("");
  const style = (id: string, name: string, size: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${id === "Heading1" ? 0 : 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  return zip([
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ],
    [
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style("Heading1", "heading 1", 32)}${style("Heading2", "heading 2", 26)}</w:styles>`,
    ],
    [
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ],
  ]);
}

/** A minimal .xlsx with the given sheets of text (R-2 roster template). */
export function xlsxOf(sheets: { name: string; rows: string[][] }[]): Uint8Array {
  const cell = (r: number, c: number, v: string) =>
    `<c r="${String.fromCharCode(65 + c)}${r}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  const sheet = (rows: string[][]) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
      .map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(i + 1, j, v)).join("")}</row>`)
      .join("")}</sheetData></worksheet>`;
  const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const T = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
  const CT = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
  return zip([
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
        .map(
          (_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}"/>`,
        )
        .join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${R}><sheets>${sheets
        .map((x, i) => `<sheet name="${esc(x.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="${T}" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join("")}</Relationships>`,
    ],
    ...sheets.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(x.rows)] as [string, string]),
  ]);
}

export function xlsxTemplate(): Uint8Array {
  const cell = (r: number, c: number, v: string) =>
    `<c r="${String.fromCharCode(65 + c)}${r}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  const sheet = (rows: string[][]) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
      .map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(i + 1, j, v)).join("")}</row>`)
      .join("")}</sheetData></worksheet>`;
  const vocab = [
    ["Bài", "Từ", "Nghĩa", "Ví dụ"],
    ["Bài 1: Greetings", "hello", "xin chào", "Hello, I am Lan."],
    ["Bài 1: Greetings", "goodbye", "tạm biệt", "Goodbye, see you tomorrow."],
    ["Bài 2: My family", "mother", "mẹ", "My mother is a teacher."],
  ];
  const questions = [
    ["Bài", "Câu hỏi", "A", "B", "C", "D", "Đáp án"],
    [
      "Bài 1: Greetings",
      "What do you say when you leave?",
      "Hello!",
      "Goodbye!",
      "Thanks!",
      "",
      "B",
    ],
    ["Bài 2: My family", "Your father's wife is your …", "sister", "mother", "aunt", "", "B"],
  ];
  const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const T = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
  const sheetCT = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
  return zip([
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${sheetCT}"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${sheetCT}"/></Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${R}><sheets><sheet name="Từ vựng" sheetId="1" r:id="rId1"/><sheet name="Câu hỏi" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${T}" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${T}" Target="worksheets/sheet2.xml"/></Relationships>`,
    ],
    ["xl/worksheets/sheet1.xml", sheet(vocab)],
    ["xl/worksheets/sheet2.xml", sheet(questions)],
  ]);
}

/** Offer bytes as a download. */
export function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
