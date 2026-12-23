import { afterEach, describe, expect, it } from "vitest";
import type { PublicLearnCourse } from "@ogc/contracts";
import { loadProgress, publicPlayer, saveStudyPass, studyPass } from "./publicLearn";

const course: PublicLearnCourse = {
  ref: "CS-003",
  title: "Daily Routines",
  summary: "",
  version: 1,
  cover: null,
  lessons: [
    {
      id: "l1",
      title: "Morning",
      blocks: [{ id: "q1", kind: "quiz", question: "Drink?", options: ["Bread", "Juice"], correct: 1 }],
    },
    { id: "l2", title: "Evening", blocks: [{ id: "t", kind: "text", text: "Hi" }] },
  ],
} as PublicLearnCourse;

afterEach(() => localStorage.clear());

describe("PB-4 browser-only player", () => {
  it("keeps the pass per course and hides answers until the lesson is done", async () => {
    expect(studyPass("london", "CS-003")).toBeNull();
    saveStudyPass("london", "CS-003", "p".repeat(32));
    expect(studyPass("london", "CS-003")).toBe("p".repeat(32));
    const api = publicPlayer("london", course);
    const before = await api.lesson("CS-003", "l1");
    expect(before?.lesson.blocks[0]).toMatchObject({ kind: "quiz", correct: -1 });
    expect(before?.completed).toBeNull();
    const r = await api.complete("CS-003", "l1", { q1: 1 }, {}, {}, {}, {});
    expect(r).toMatchObject({ ok: true, score: 100 });
    const after = await api.lesson("CS-003", "l1");
    expect(after?.lesson.blocks[0]).toMatchObject({ correct: 1 });
    expect(after?.completed?.score).toBe(100);
    const [mine] = (await api.mine())!;
    expect(mine).toMatchObject({ completedLessons: 1, pct: 50 });
    expect(Object.keys(loadProgress("london", "CS-003"))).toEqual(["l1"]);
    expect(api.lessonPath("CS-003", "l2")).toBe("/showcase/london/CS-003/learn/l2");
  });
});
