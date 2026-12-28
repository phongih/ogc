// K12-3a: ManageBac's term gradebook cells, in both shapes (DP and MYP, as EduOS found).
import { describe, expect, it } from "vitest";
import { criterionCode, gradeCell } from "./managebac.js";

describe("ManageBac gradebook cells", () => {
  it("DP: points out of the maximum and the grade given", () => {
    expect(gradeCell({ id: 8003, score: 35, max_points: 40, group_mark: "7" })).toMatchObject({
      task: "8003",
      points: 35,
      maxPoints: 40,
      mark: "7",
      levels: [],
      status: "graded",
    });
  });
  it("MYP: criterion levels; a criterion without a score is left out", () => {
    expect(
      gradeCell({
        task_id: 8001,
        criterion_grades: [
          { label: "Criterion A: Analysing", score: "5" },
          { label: "B", score: null },
          { criterion: "C", score: 0 },
        ],
      }),
    ).toMatchObject({
      levels: [
        { code: "A", score: 5 },
        { code: "C", score: 0 },
      ],
      status: "graded",
    });
  });
  it("complete / incomplete, N/A, a hand-in waiting, and an empty cell", () => {
    expect(gradeCell({ id: 1, binary: "completed" })?.status).toBe("complete");
    expect(
      gradeCell({ id: 1, binary: "incompleted", updated_at: "2026-09-01T00:00:00Z" })?.status,
    ).toBe("incomplete");
    expect(gradeCell({ id: 1, group_mark: "N/A" })?.status).toBe("na");
    expect(
      gradeCell({ id: 1, dropbox_status: "submitted", updated_at: "2026-09-01T00:00:00Z" })?.status,
    ).toBe("submitted");
    expect(gradeCell({ id: 1 })).toBeNull();
    expect(gradeCell({ id: "x", score: 3 })).toBeNull();
  });
  it("reads a criterion's code from ManageBac's labels", () => {
    expect(criterionCode("A")).toBe("A");
    expect(criterionCode("criterion d")).toBe("D");
    expect(criterionCode("B: Organizing")).toBe("B");
    expect(criterionCode("Spoken Language")).toBe("Spoken Langu");
  });
});
