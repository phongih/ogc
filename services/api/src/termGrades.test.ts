// K12-3c: OGC's suggestion never averages — the level met most often, among equals the latest;
// MYP's total of the four criteria gives the 1–7 grade by the year's boundaries.
import { describe, expect, it } from "vitest";
import { gradeFor, MYP_BOUNDARIES, suggestLevel } from "@ogc/contracts";

describe("term grade suggestions", () => {
  it("the level met most often; among equals the most recent", () => {
    expect(suggestLevel([])).toBeNull();
    expect(suggestLevel([4, 6, 6, 5])).toBe(6);
    expect(suggestLevel([4, 6, 5])).toBe(5);
    expect(suggestLevel([6, 4, 4, 6])).toBe(6);
  });
  it("MYP: the total /32 by SNA's report-card bands", () => {
    expect(gradeFor(32, MYP_BOUNDARIES)).toBe("7");
    expect(gradeFor(28, MYP_BOUNDARIES)).toBe("7");
    expect(gradeFor(27, MYP_BOUNDARIES)).toBe("6");
    expect(gradeFor(19, MYP_BOUNDARIES)).toBe("5");
    expect(gradeFor(18, MYP_BOUNDARIES)).toBe("4");
    expect(gradeFor(10, MYP_BOUNDARIES)).toBe("3");
    expect(gradeFor(9, MYP_BOUNDARIES)).toBe("2");
    expect(gradeFor(5, MYP_BOUNDARIES)).toBe("1");
    expect(gradeFor(0, MYP_BOUNDARIES)).toBe("1");
  });
});
