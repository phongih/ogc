import { describe, expect, it } from "vitest";
import { centerToday, dueLabel, dueState } from "./due";

describe("due dates (C-4)", () => {
  it("counts in the center's day", () => {
    expect(centerToday(Date.parse("2026-12-21T17:30:00Z"))).toBe("2026-12-22"); // 00:30 in Vietnam
  });
  it("soon within 3 days, overdue after, done when finished", () => {
    const today = "2026-12-21";
    expect(dueState({ dueOn: null, pct: 0 }, today)).toBeNull();
    expect(dueState({ dueOn: "2026-12-24", pct: 40 }, today)).toEqual({ kind: "soon", days: 3 });
    expect(dueState({ dueOn: "2026-12-25", pct: 40 }, today)).toEqual({ kind: "later", days: 4 });
    expect(dueState({ dueOn: "2026-12-20", pct: 40 }, today)).toEqual({ kind: "overdue", days: -1 });
    expect(dueState({ dueOn: "2026-12-20", pct: 100 }, today)?.kind).toBe("done");
  });
  it("labels", () => {
    expect(dueLabel("2026-12-04", "vi-VN")).toBe("04/12");
  });
});

import { stepsOf } from "./ClassCoursesView";
describe("lesson steps (C-5)", () => {
  const b = (id: string, kind: string) => ({ id, kind, text: id }) as never;
  it("a heading starts a step; no headings → block by block", () => {
    expect(stepsOf([b("h1", "heading"), b("t1", "text"), b("h2", "heading"), b("q", "quiz")]).map((s) => s.length)).toEqual([2, 2]);
    expect(stepsOf([b("t1", "text"), b("t2", "text"), b("q", "quiz")]).map((s) => s.length)).toEqual([1, 1, 1]);
    expect(stepsOf([b("t1", "text"), b("q", "quiz")]).map((s) => s.length)).toEqual([2]);
    expect(stepsOf([b("h1", "heading"), b("h2", "heading"), b("t", "text"), b("h3", "heading"), b("q", "quiz")]).map((s) => s.length)).toEqual([3, 2]);
  });
});
