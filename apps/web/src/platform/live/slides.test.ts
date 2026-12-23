import { describe, expect, it } from "vitest";
import { askFromSlide, liveSlides, teacherNote } from "./slides";

describe("TM-1 liveSlides", () => {
  it("opens with a title slide, skips dividers and splits vocab per card", () => {
    const lesson = {
      id: "l",
      title: "Unit 5",
      blocks: [
        { id: "a", kind: "divider" },
        { id: "b", kind: "quiz", question: "Drink?", options: ["Bread", "Juice"], correct: 1 },
        { id: "c", kind: "vocab", title: "Food", cards: [{ word: "rice" }, { word: "noodles" }] },
      ],
    } as never;
    const s = liveSlides(lesson);
    expect(s).toHaveLength(4);
    expect(teacherNote(s[1]!)).toContain("Juice");
  });
  it("still gives one slide when the class has no course", () => {
    expect(liveSlides(undefined)).toHaveLength(1);
  });
});

describe("LQ-1 askFromSlide", () => {
  it("makes a choice from a quiz and a typed answer from a vocab card", () => {
    const s = liveSlides({
      id: "l",
      title: "U",
      blocks: [
        { id: "b", kind: "quiz", question: "Drink?", options: ["Bread", "Juice"], correct: 1 },
        {
          id: "c",
          kind: "vocab",
          title: "Food",
          cards: [{ word: "noodles", meaning: "mì", example: "", translation: "", imageUrl: "" }],
        },
        { id: "d", kind: "heading", text: "Hi" },
      ],
    } as never);
    expect(askFromSlide(s[1]!)).toMatchObject({
      kind: "choice",
      options: ["Bread", "Juice"],
      correct: 1,
    });
    expect(askFromSlide(s[2]!)).toMatchObject({ kind: "text", prompt: "mì", answers: ["noodles"] });
    expect(askFromSlide(s[3]!)).toBeNull();
    expect(askFromSlide(s[0]!)).toBeNull();
  });
});
