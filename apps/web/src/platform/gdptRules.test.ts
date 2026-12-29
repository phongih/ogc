// HB-1: the TT 22/2021 rules the học bạ uses.
import { describe, expect, it } from "vitest";
import {
  gdptDefaultAssess,
  gdptLearning,
  gdptOutcome,
  gdptTermAverage,
  gdptTermPass,
  gdptTitle,
  gdptYearAverage,
  type GdptSubjectResult,
} from "@ogc/contracts";

const sc = (...avgs: number[]): GdptSubjectResult[] =>
  avgs.map((avg) => ({ assess: "score", avg }));
const pass = (p: boolean): GdptSubjectResult => ({ assess: "comment", pass: p });

describe("GDPT rules (TT 22/2021)", () => {
  it("knows the subjects assessed by comment", () => {
    expect(gdptDefaultAssess("Giáo dục thể chất")).toBe("comment");
    expect(gdptDefaultAssess("Hoạt động trải nghiệm, hướng nghiệp")).toBe("comment");
    expect(gdptDefaultAssess("Nội dung giáo dục của địa phương")).toBe("comment");
    expect(gdptDefaultAssess("Mĩ thuật")).toBe("comment");
    expect(gdptDefaultAssess("Ngữ văn")).toBe("score");
  });

  it("computes ĐTBmhk and ĐTBmcn to one decimal", () => {
    // (8 + 7 + 9 + 2·7.5 + 3·8) / (3 + 5) = 63 / 8 = 7.875 → 7.9
    expect(gdptTermAverage(["8", "7", "9"], "7.5", "8")).toBe(7.9);
    expect(gdptTermAverage(["8", "7"], null, "8")).toBeNull();
    expect(gdptTermAverage(["8", "11"], "7", "8")).toBeNull();
    // (6.4 + 2·7.3) / 3 = 7.0
    expect(gdptYearAverage(6.4, 7.3)).toBe(7);
    expect(gdptYearAverage(null, 7)).toBeNull();
  });

  it("passes a comment subject with 2/3 Đạt, the end-of-term one among them", () => {
    expect(gdptTermPass(["Đ", "CĐ"], "Đ", "Đ")).toBe(true);
    expect(gdptTermPass(["Đ", "Đ"], "Đ", "CĐ")).toBe(false);
    expect(gdptTermPass(["CĐ", "CĐ"], "Đ", "Đ")).toBe(false);
    expect(gdptTermPass(["Đ"], null, "Đ")).toBeNull();
  });

  it("rates kết quả học tập", () => {
    expect(gdptLearning([...sc(8, 8, 8, 8, 8, 8, 6.5), pass(true)])).toBe("tot");
    expect(gdptLearning([...sc(8, 8, 8, 8, 8, 8, 6.4), pass(true)])).toBe("kha");
    expect(gdptLearning([...sc(8, 8, 8, 8, 8, 8, 9), pass(false)])).toBe("dat");
    expect(gdptLearning([...sc(5, 5, 5, 5, 5, 5, 3.4)])).toBe("chua_dat");
    expect(gdptLearning([...sc(8, 8, 8, 8, 8, 8), pass(false), pass(false)])).toBe("chua_dat");
    // fewer than 6 scored subjects: every one must reach the mark
    expect(gdptLearning(sc(8.5, 8, 9))).toBe("tot");
    expect(gdptLearning([{ assess: "score", avg: null }])).toBeNull();
  });

  it("names Học sinh Xuất sắc / Giỏi and proposes the year's outcome", () => {
    const top = sc(9, 9, 9, 9, 9, 9, 7);
    expect(gdptTitle("tot", "tot", top)).toBe("xuat_sac");
    expect(gdptTitle("tot", "tot", sc(9, 9, 8, 8, 8, 8))).toBe("gioi");
    expect(gdptTitle("kha", "tot", top)).toBeNull();
    expect(gdptOutcome("dat", "dat", 45)).toBe("len_lop");
    expect(gdptOutcome("tot", "tot", 46)).toBe("o_lai_lop");
    expect(gdptOutcome("chua_dat", "tot", 0)).toBe("ren_luyen_he");
    expect(gdptOutcome("kha", "chua_dat", 0)).toBe("kiem_tra_lai");
  });
});
