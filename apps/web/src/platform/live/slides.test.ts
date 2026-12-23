import { describe, expect, it } from "vitest";
import { liveSlides, teacherNote } from "./slides";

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
