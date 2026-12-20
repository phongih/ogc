import { describe, expect, it } from "vitest";
import { contentIssue, type CourseContent } from "@ogc/contracts";
import { cloneContent, composeSummary, fillLesson, parseQuestions, parseText, parseVocab, shapeLessons, splitSummary, templateBlocks } from "./courseWizardKit";

describe("course wizard kit", () => {
  it("reads vocabulary lines with dashes, colons or tabs; skips lines without a meaning", () => {
    const r = parseVocab("apple - quả táo - I eat an apple.\n2. banana – quả chuối\n- cat: con mèo\ndog\tcon chó\nlonely\n\n");
    expect(r.cards.map((c) => [c.word, c.meaning, c.example])).toEqual([
      ["apple", "quả táo", "I eat an apple."],
      ["banana", "quả chuối", ""],
      ["cat", "con mèo", ""],
      ["dog", "con chó", ""],
    ]);
    expect(r.skipped).toBe(1);
  });

  it("reads questions separated by blank lines; * or (x) marks the answer; flags bad ones", () => {
    const r = parseQuestions("1. What colour is the sky?\nA. *blue\nB. green\n\nPick one\nyes (x)\nno\n\nNo answer\na\nb\n\nOne option\n*a");
    expect(r.questions).toEqual([
      { question: "What colour is the sky?", options: ["blue", "green"], correct: 0 },
      { question: "Pick one", options: ["yes", "no"], correct: 0 },
    ]);
    expect(r.problems).toEqual(["3", "4"]);
  });

  it("joins paragraphs into text blocks up to the length limit", () => {
    expect(parseText("one\n\ntwo")).toEqual(["one\n\ntwo"]);
    expect(parseText(`${"a".repeat(1500)}\n\n${"b".repeat(1500)}`)).toHaveLength(2);
  });

  it("templates give valid drafts; pasted content fills the template's empty blocks first", () => {
    const lessons = shapeLessons([{ id: "l1", title: "Lesson 1", blocks: [] }], ["Hello", "Family"], "standard");
    expect(lessons.map((l) => l.title)).toEqual(["Hello", "Family"]);
    expect(lessons[0]!.id).toBe("l1");
    expect(lessons[0]!.blocks.map((b) => b.kind)).toEqual(templateBlocks("standard").map((b) => b.kind));
    const c: CourseContent = { title: "Starters", level: "A1", summary: "", lessons };
    expect(contentIssue(c, "draft")).toBeNull();
    const filled = fillLesson(lessons[0]!, {
      cards: parseVocab("apple - quả táo").cards,
      questions: parseQuestions("Q?\n*a\nb").questions,
      paragraphs: ["Hi"],
    });
    expect(filled.blocks.length).toBe(lessons[0]!.blocks.length);
    expect(filled.blocks.find((b) => b.kind === "vocab")).toMatchObject({ cards: [{ word: "apple" }] });
    expect(filled.blocks.find((b) => b.kind === "practice")).toMatchObject({ questions: [{ question: "Q?" }] });
    expect(filled.blocks.find((b) => b.kind === "text")).toMatchObject({ text: "Hi" });
    // 13 words: the template's deck takes 12, a new deck the 13th
    const more = fillLesson(lessons[1]!, { cards: Array.from({ length: 13 }, (_, i) => ({ word: `w${i}`, meaning: "m", example: "", translation: "", imageUrl: "" })) });
    expect(more.blocks.filter((b) => b.kind === "vocab")).toHaveLength(2);
    expect(contentIssue({ ...c, lessons: [filled, more] }, "draft")).toBeNull();
  });

  it("a copy has fresh ids and the new title; the summary keeps the audience apart", () => {
    const src: CourseContent = { title: "Old", level: "A1", summary: "", lessons: [{ id: "l1", title: "One", blocks: [{ id: "t1", kind: "text", text: "x" }] }] };
    const copy = cloneContent(src, "New", "A2", "s");
    expect(copy).toMatchObject({ title: "New", level: "A2", summary: "s", lessons: [{ title: "One", blocks: [{ kind: "text", text: "x" }] }] });
    expect(copy.lessons[0]!.id).not.toBe("l1");
    const s = composeSummary("Speak about family.", "children 8–10");
    expect(splitSummary(s)).toEqual({ description: "Speak about family.", audience: "children 8–10" });
    expect(splitSummary("Just text")).toEqual({ description: "Just text", audience: "" });
  });
});
