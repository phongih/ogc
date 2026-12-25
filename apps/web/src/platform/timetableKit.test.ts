import { describe, expect, it } from "vitest";
import { parseDay, periodNumber, rowsOfPaste } from "./timetableKit";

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

describe("bell schedule pasted as lines (K12-MB-2d)", () => {
  it("reads labels, 24 h or AM/PM times, and breaks", async () => {
    const { bellRowsOfText } = await import("./timetableKit");
    const r = bellRowsOfText(
      "Tiết 0 (Homeroom)\t08:00\t08:15\nTiết 1, 08:15, 09:00\nTiết 3 (Break) 09:45 10:00\n7 Lunch 12:15–13:00\nTiết 11 03:15 PM 04:30 PM\nnonsense line\n",
    );
    expect(r.rows).toEqual([
      { label: "Tiết 0 (Homeroom)", startsAt: "08:00", endsAt: "08:15", kind: "lesson" },
      { label: "Tiết 1", startsAt: "08:15", endsAt: "09:00", kind: "lesson" },
      { label: "Tiết 3 (Break)", startsAt: "09:45", endsAt: "10:00", kind: "break" },
      { label: "7 Lunch", startsAt: "12:15", endsAt: "13:00", kind: "break" },
      { label: "Tiết 11", startsAt: "15:15", endsAt: "16:30", kind: "lesson" },
    ]);
    expect(r.unread).toEqual([6]);
  });
});

describe("periodNumber", () => {
  it("reads the number of a period's name", () => {
    expect(periodNumber("Tiết 3")).toBe(3);
    expect(periodNumber("Tiết 3 (Break)")).toBe(3);
    expect(periodNumber("Period 0 (Homeroom)")).toBe(0);
    expect(periodNumber("Lunch")).toBeNull();
  });
});
