import { describe, expect, it } from "vitest";
import { parseDay, rowsOfPaste } from "./timetableKit";

describe("timetable import (K12-2a)", () => {
  it("reads Vietnamese, English and rotation days", () => {
    expect(parseDay("Thứ 2", "weekly")).toBe(1);
    expect(parseDay("thu 7", "weekly")).toBe(6);
    expect(parseDay("T5", "weekly")).toBe(4);
    expect(parseDay("CN", "weekly")).toBe(7);
    expect(parseDay("Wednesday", "weekly")).toBe(3);
    expect(parseDay("3", "weekly")).toBe(3);
    expect(parseDay("Day 6", "rotation")).toBe(6);
    expect(parseDay("Ngày 2", "rotation")).toBe(2);
    expect(parseDay("Thứ 2", "rotation")).toBeNull();
    expect(parseDay("", "weekly")).toBeNull();
  });
  it("skips the header and reports lines it cannot read", () => {
    const r = rowsOfPaste(
      "Lớp\tNgày\tTiết\tPhòng\n6A1 Toán\tThứ 2\tTiết 1\tP.201\n6A1 Văn\t?\tTiết 2\t\n",
      "weekly",
    );
    expect(r.rows).toEqual([{ class: "6A1 Toán", day: 1, period: "Tiết 1", room: "P.201" }]);
    expect(r.unread).toEqual([2]);
  });
});
