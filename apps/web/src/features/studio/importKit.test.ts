import { describe, expect, it } from "vitest";
import { contentIssue } from "@ogc/contracts";
import { docxTemplate, fromCsv, fromDocx, fromPptx, fromXlsx, importFile, parseCsv, unzip, xlsxTemplate, zip } from "./importKit";

const buf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const kinds = (r: { lessons: { blocks: { kind: string }[] }[] }) => r.lessons.map((l) => l.blocks.map((b) => b.kind));
const valid = (r: { lessons: unknown[] }) => contentIssue({ title: "Imported", level: "A1", summary: "", lessons: r.lessons }, "draft");

describe("import lesson files", () => {
  it("the Word template reads back: two lessons, vocabulary, questions, a heading and text", async () => {
    const r = fromDocx(await unzip(buf(docxTemplate())), "Mẫu");
    expect(r.lessons.map((l) => l.title)).toEqual(["Bài 1: Greetings", "Bài 2: My family"]);
    expect(kinds(r)).toEqual([
      ["heading", "vocab", "heading", "practice", "heading", "text"],
      ["vocab"],
    ]);
    const l1 = r.lessons[0]!.blocks;
    expect(l1[1]).toMatchObject({ cards: [{ word: "hello", meaning: "xin chào", example: "Hello, I am Lan." }, { word: "goodbye" }, { word: "thank you", meaning: "cảm ơn" }] });
    expect(l1[3]).toMatchObject({ questions: [{ correct: 0, options: ["Good morning!", "Good night!", "Goodbye!"] }, { correct: 1 }] });
    expect(valid(r)).toBeNull();
  });

  it("Word heading styles are found by name even when the id is localized; tables are vocabulary", async () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const p = (t: string, s?: string) => `<w:p>${s ? `<w:pPr><w:pStyle w:val="${s}"/></w:pPr>` : ""}<w:r><w:t>${t}</w:t></w:r></w:p>`;
    const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
    const files = new Map([
      ["word/styles.xml", `<w:styles ${W}><w:style w:styleId="u1"><w:name w:val="heading 1"/></w:style></w:styles>`],
      [
        "word/document.xml",
        `<w:document ${W}><w:body>${p("Family", "u1")}<w:tbl><w:tr>${cell("Từ")}${cell("Nghĩa")}</w:tr><w:tr>${cell("mother")}${cell("mẹ")}</w:tr></w:tbl>${p("<w:drawing/>")}</w:body></w:document>`,
      ],
    ]);
    const r = fromDocx(files, "x");
    expect(r.lessons).toEqual([expect.objectContaining({ title: "Family", blocks: [expect.objectContaining({ kind: "vocab", cards: [expect.objectContaining({ word: "mother" })] })] })]);
    expect(r.images).toBe(1);
  });

  it("the Excel template reads back: vocabulary and questions grouped by lesson", async () => {
    const r = fromXlsx(await unzip(buf(xlsxTemplate())), "Mẫu");
    expect(r.lessons.map((l) => l.title)).toEqual(["Bài 1: Greetings", "Bài 2: My family"]);
    expect(kinds(r)).toEqual([["vocab", "practice"], ["vocab", "practice"]]);
    expect(r.lessons[0]!.blocks[1]).toMatchObject({ questions: [{ question: "What do you say when you leave?", options: ["Hello!", "Goodbye!", "Thanks!"], correct: 1 }] });
    expect(valid(r)).toBeNull();
  });

  it("CSV with quotes and semicolons; without a header the first two columns are word and meaning", () => {
    expect(parseCsv('a;"b; c";"say ""hi"""\n1;2;3')).toEqual([["a", "b; c", 'say "hi"'], ["1", "2", "3"]]);
    const r = fromCsv("apple,quả táo\nbanana,quả chuối\n", "Fruits");
    expect(r.lessons).toEqual([expect.objectContaining({ title: "Fruits", blocks: [expect.objectContaining({ kind: "vocab" })] })]);
    const q = fromCsv("Câu hỏi,A,B,Đáp án\n2+2?,3,4,B\nbad,1,,A\n", "Maths");
    expect(q.lessons[0]!.blocks).toEqual([expect.objectContaining({ kind: "practice", questions: [{ question: "2+2?", options: ["3", "4"], correct: 1 }] })]);
    expect(q.skipped).toBe(1);
  });

  it("PowerPoint: one reading page per slide; a 'Bài 1' slide starts a lesson", () => {
    const slide = (title: string, body: string, pic = false) =>
      `<p:sld xmlns:p="p" xmlns:a="a"><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody></p:sp>${pic ? "<p:pic/>" : ""}</p:sld>`;
    const files = new Map([
      ["ppt/slides/slide10.xml", slide("Last", "end")],
      ["ppt/slides/slide1.xml", slide("Bài 1: Animals", "")],
      ["ppt/slides/slide2.xml", slide("Cats", "Cats like milk.", true)],
    ]);
    const r = fromPptx(files, "Deck");
    expect(r.lessons).toEqual([
      expect.objectContaining({ title: "Bài 1: Animals", blocks: [expect.objectContaining({ kind: "book_page", pages: [{ heading: "Cats", body: "Cats like milk." }, { heading: "Last", body: "end" }] })] }),
    ]);
    expect(r.images).toBe(1);
  });

  it("reads compressed zip entries too", async () => {
    if (typeof CompressionStream === "undefined") return;
    const data = new TextEncoder().encode("<a>xin chào</a>");
    const cs = new CompressionStream("deflate-raw");
    const w = cs.writable.getWriter();
    void w.write(data);
    void w.close();
    const parts: Uint8Array[] = [];
    const rd = cs.readable.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value);
    }
    const comp = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      comp.set(p, at);
      at += p.length;
    }
    // a stored zip, then switch its one entry to deflate with the compressed bytes
    const z = zip([["x.xml", "_".repeat(comp.length)]]);
    const v = new DataView(z.buffer);
    const name = 5;
    z.set(comp, 30 + name);
    v.setUint16(8, 8, true);
    const cd = v.getUint32(z.length - 22 + 16, true);
    v.setUint16(cd + 10, 8, true);
    v.setUint32(cd + 24, data.length, true);
    expect((await unzip(buf(z))).get("x.xml")).toBe("<a>xin chào</a>");
  });

  it("refuses old Office formats and other files", async () => {
    await expect(importFile(new File(["x"], "a.doc"))).rejects.toThrow("old_format");
    await expect(importFile(new File(["x"], "a.pdf"))).rejects.toThrow("unsupported");
    await expect(importFile(new File(["x"], "a.docx"))).rejects.toThrow("not_zip");
  });
});
