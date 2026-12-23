import { describe, expect, it } from "vitest";
import { suggestCode } from "./showcase";

describe("PB-2 suggestCode", () => {
  it("level and the first words of the title, upper case, no accents", () => {
    expect(suggestCode("A1", "Daily Routines & Morning Habits")).toBe("A1-DAILY-ROUTINES");
    expect(suggestCode("B1", "Tiếng Anh giao tiếp")).toBe("B1-TIENG-ANH");
    expect(suggestCode("", "Đọc hiểu").length).toBeLessThanOrEqual(32);
  });
});
