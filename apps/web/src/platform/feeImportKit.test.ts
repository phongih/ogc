// K12-4e: reading a fee schedule — OGC's template and the EduOS / iPortal one.
import { describe, expect, it } from "vitest";
import { amountOf, dateOf, feeRowsOf } from "./feeImportKit";

const grades = [
  { id: "g6", label: "Lớp 6", number: 6 },
  { id: "g7", label: "Lớp 7", number: 7 },
];

describe("feeImportKit", () => {
  it("reads dates and amounts as finance offices write them", () => {
    expect(dateOf("10/08/2026")).toBe("2026-08-10");
    expect(dateOf("1-9-2026")).toBe("2026-09-01");
    expect(dateOf("46244")).toBe("2026-08-10");
    expect(dateOf("31/02/2026")).toBeNull();
    expect(amountOf("20.000.000")).toBe(20_000_000);
    expect(amountOf("4,500,000 ₫")).toBe(4_500_000);
    expect(amountOf("20000000")).toBe(20_000_000);
  });

  it("reads OGC's template under a title row", () => {
    const sh = feeRowsOf(
      [
        ["BIỂU PHÍ NĂM HỌC: 2026-2027 - THCS"],
        ["Nhóm", "Nội dung thu", "Số tiền", "Đợt thu", "Hạn nộp", "Khối áp dụng", "Tự chọn"],
        ["Học phí", "Học phí HK1", "20.000.000", "Học kỳ 1", "10/08/2026", "6, Lớp 7", ""],
        ["Xe đưa đón", "Xe HK1", "4500000", "Học kỳ 1", "10/08/2026", "", "Có"],
        ["", "Phí lạ", "abc", "", "", "9", ""],
      ],
      grades,
    );
    expect(sh).toMatchObject({ year: "2026-2027", layout: "ogc" });
    expect(sh.rows[0]!.item).toEqual({
      category: "tuition",
      name: "Học phí HK1",
      amountVnd: 20_000_000,
      period: "Học kỳ 1",
      dueDate: "2026-08-10",
      optional: false,
      gradeIds: ["g6", "g7"],
    });
    expect(sh.rows[1]!.item).toMatchObject({ category: "bus", optional: true, gradeIds: [] });
    expect(sh.rows[2]).toMatchObject({
      line: 5,
      item: null,
      issues: ["bad_amount", "no_period", "bad_date", "unknown_grade"],
      unknownGrades: ["9"],
    });
  });

  it("reads the EduOS / iPortal template: SPL1 codes, instalment from the dates", () => {
    const sh = feeRowsOf(
      [
        ["BIỂU PHÍ NĂM HỌC: 2026-2027 - TRUNG HỌC CƠ SỞ"],
        [
          "SPL1_Ma",
          "SPL1_Ten",
          "Nội dung thu",
          "Số tiền",
          "Hạn nộp",
          "Ngày bắt đầu",
          "Ngày kết thúc",
          "Khối áp dụng",
        ],
        [
          "SP1_001",
          "Học phí",
          "Học phí NH 26-27",
          "180000000",
          "",
          "01-08-2026",
          "31-05-2027",
          "6,7",
        ],
        [
          "SP1_004",
          "Phí khác",
          "Đồng phục",
          "1500000",
          "15-08-2026",
          "01-08-2026",
          "31-08-2026",
          "",
        ],
      ],
      grades,
    );
    expect(sh.layout).toBe("eduos");
    expect(sh.rows[0]!.item).toMatchObject({
      category: "tuition",
      period: "08/2026–05/2027",
      dueDate: "2026-08-01",
      gradeIds: ["g6", "g7"],
    });
    expect(sh.rows[1]!.item).toMatchObject({ category: "uniform", dueDate: "2026-08-15" });
  });
});
