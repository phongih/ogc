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
