import { describe, expect, it } from "vitest";
import { PLACEMENT, forMode, kidsItems, levelsAround, levelsForAge, pickLevel, placementLevel } from "./banks";

describe("PB-5 public modes", () => {
  it("placement: right answers → a level, and the levels to look for", () => {
    expect(placementLevel([])).toBe("A1");
    expect(placementLevel(PLACEMENT.map((q) => q.correct))).toBe("B2");
    expect(placementLevel(PLACEMENT.map((q, i) => (i < 5 ? q.correct : -1)))).toBe("A2");
    expect(levelsAround("A1")).toEqual(["A1", "A2"]);
    expect(levelsAround("B1")).toEqual(["B1", "A2", "B2"]);
  });
  it("age → a level the school teaches", () => {
    expect(pickLevel(levelsForAge("4-6"), ["A1", "B1"])).toBe("A1");
    expect(pickLevel(levelsForAge("13-15"), ["a2", "B1"])).toBe("a2");
    expect(pickLevel(["C1"], ["A1"])).toBe("");
  });
  it("kids game: five items, three words each, the right one first", () => {
    const it = kidsItems("7-9", 5, 42);
    expect(it).toHaveLength(5);
    expect(new Set(it.map((x) => x.emoji)).size).toBe(5);
  });
  it("courses per mode; a school with no tags shows everything in both", () => {
    const kid = { needs: ["young_learner"] };
    const adult = { needs: ["travel"] };
    expect(forMode([kid, adult], "kids")).toEqual([kid]);
    expect(forMode([kid, adult], "adult")).toEqual([adult]);
    expect(forMode([adult], "kids")).toEqual([adult]);
  });
});
