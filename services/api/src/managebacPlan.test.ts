// K12-MB-1: the import plan, without a database — AP courses listed under ManageBac's "hs" go to
// the school's AP programme with the same year, terms and holidays (owner 24/12).
import { describe, expect, it } from "vitest";
import { planStructure, type OgcState } from "./domains/schoolManagebac.js";
import {
  periodNumber,
  placeholderPeriods,
  slotsOf,
  withAp,
  type MbStructure,
} from "./managebac.js";

const year = {
  id: "41",
  code: "hs",
  name: "August 2026 – June 2027",
  startsOn: "2026-08-07",
  endsOn: "2027-06-11",
  terms: [
    { id: "411", name: "Semester 1 - Quarter 1", startsOn: "2026-08-07", endsOn: "2026-10-04" },
  ],
  holidays: [{ from: "2027-02-01", to: "2027-02-12" }],
};
const mb: MbStructure = {
  school: "SNA",
  programmes: [{ code: "hs", name: "High School" }],
  years: [year],
  subjects: [
    { id: "1", code: "hs", name: "Biology", group: "" },
    { id: "2", code: "hs", name: "AP Environmental Science", group: "" },
    { id: "3", code: "hs", name: "Study Hall AP", group: "" },
    { id: "4", code: "hs", name: "Applied Maths", group: "" },
  ],
};
const empty: OgcState = {
  programmes: [],
  years: [],
  terms: [],
  holidays: [],
  subjects: [],
  ext: [],
};

describe("ManageBac import plan — AP (K12-MB-1)", () => {
  it("moves the AP courses of hs to a programme ap with the same year", () => {
    const m = withAp(mb);
    expect(m.subjects.map((x) => [x.name, x.code])).toEqual([
      ["Biology", "hs"],
      ["AP Environmental Science", "ap"],
      ["Study Hall AP", "ap"],
      ["Applied Maths", "hs"],
    ]);
    expect(m.years.map((y) => [y.code, y.id, y.terms[0]!.id])).toEqual([
      ["hs", "41", "411"],
      ["ap", "ap:41", "ap:411"],
    ]);
    expect(withAp(m)).toBe(m); // once
  });

  it("imports AP into the school's AP programme; without one it is reported missing", () => {
    const withProgrammes: OgcState = {
      ...empty,
      programmes: [
        { id: "p-thpt", preset: "gdpt_upper", name: "THPT (GDPT 2018)" },
        { id: "p-ap", preset: "us_ap", name: "AP (College Board)" },
      ],
    };
    const { plan, ops } = planStructure(mb, withProgrammes, "2026-12-24");
    expect(plan.programmes.map((p) => [p.code, p.ogc, p.how])).toEqual([
      ["hs", "THPT (GDPT 2018)", "matched"],
      ["ap", "AP (College Board)", "matched"],
    ]);
    expect(ops.years.map((y) => [y.programmeId, y.label, y.current])).toEqual([
      ["p-thpt", "August 2026 – June 2027", true],
      ["p-ap", "August 2026 – June 2027", true],
    ]);
    expect(ops.holidays).toHaveLength(2);
    expect(ops.subjects.map((x) => [x.programmeId, x.name])).toEqual([
      ["p-thpt", "Biology"],
      ["p-ap", "AP Environmental Science"],
      ["p-ap", "Study Hall AP"],
      ["p-thpt", "Applied Maths"],
    ]);
    const none = planStructure(
      mb,
      { ...empty, programmes: [withProgrammes.programmes[0]!] },
      "2026-12-24",
    );
    expect(none.plan.programmes.find((p) => p.code === "ap")).toMatchObject({
      how: "missing",
      preset: "us_ap",
    });
    expect(none.ops.subjects.map((x) => x.name)).toEqual(["Biology", "Applied Maths"]);
  });
});

describe("ManageBac timetables (K12-MB-2b)", () => {
  it("reads the period number of an OGC label", () => {
    expect(
      ["Tiết 3", "Period 10", "P3", "3", "Ra chơi", "Tiết 1 (chào cờ)"].map(periodNumber),
    ).toEqual([3, 10, 3, 3, null, 1]);
  });
  it("keeps the enabled slots of the year block, once each", () => {
    const tt = {
      timetable: {
        academic_years: [
          {
            start_date: "2026-08-10",
            end_date: "2027-06-11",
            slots: [
              { day: 1, period: 2, location: "R1", enabled: true },
              { day: 1, period: 2, location: "R1", enabled: true },
              { day: 2, period: 3, enabled: false },
              { day: 9, period: 1 },
            ],
          },
        ],
      },
    };
    expect(slotsOf(tt, "2026-08-20", "2027-06-10")).toEqual([{ day: 1, period: 2, room: "R1" }]);
    expect(slotsOf(tt, "2024-08-01", "2025-06-30")).toEqual([]);
  });
  it("makes at most 16 placeholder periods inside the day", () => {
    const p = placeholderPeriods(30);
    expect(p).toHaveLength(16);
    expect(p[0]).toEqual({ label: "Tiết 1", startsAt: "07:30", endsAt: "08:15" });
    expect(p.at(-1)!.endsAt <= "23:59").toBe(true);
  });
});
