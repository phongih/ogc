// K12-MB-1: the import plan, without a database — AP courses listed under ManageBac's "hs" go to
// the school's AP programme with the same year, terms and holidays (owner 24/12).
import { describe, expect, it } from "vitest";
import { planStructure, type OgcState } from "./domains/schoolManagebac.js";
import { planStudents, type StudentsState } from "./domains/schoolMbStudents.js";
import { maskPhone } from "./domains/schoolMbPhotos.js";
import { MB_AVATAR, phoneOf } from "./managebac.js";
import {
  mbClient,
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
    const p = placeholderPeriods(0, 30);
    expect(p).toHaveLength(16);
    expect(p[0]).toEqual({ label: "Tiết 0", startsAt: "07:30", endsAt: "08:15" });
    expect(placeholderPeriods(1, 3).map((x) => x.label)).toEqual(["Tiết 1", "Tiết 2", "Tiết 3"]);
    expect(p.at(-1)!.endsAt <= "23:59").toBe(true);
  });
});

describe("ManageBac structure — align a year made by hand (owner 25/12)", () => {
  const mbPyp: MbStructure = {
    school: "SNA",
    programmes: [{ code: "ibpyp", name: "IB PYP" }],
    years: [
      {
        id: "61",
        code: "ibpyp",
        name: "August 2026 – June 2027",
        startsOn: "2026-08-10",
        endsOn: "2027-06-11",
        terms: [
          {
            id: "611",
            name: "Semester 1 - Quarter 1",
            startsOn: "2026-08-10",
            endsOn: "2026-10-02",
          },
          {
            id: "612",
            name: "Semester 1 - Quarter 2",
            startsOn: "2026-10-05",
            endsOn: "2027-01-01",
          },
          {
            id: "613",
            name: "Semester 2 - Quarter 3",
            startsOn: "2027-01-04",
            endsOn: "2027-03-05",
          },
          {
            id: "614",
            name: "Semester 2 - Quarter 4",
            startsOn: "2027-03-08",
            endsOn: "2027-06-11",
          },
        ],
        holidays: [],
      },
    ],
    subjects: [],
  };
  const byHand: OgcState = {
    ...empty,
    programmes: [{ id: "p-pyp", preset: "ib_pyp", name: "IB PYP" }],
    years: [
      {
        id: "y",
        programme_id: "p-pyp",
        label: "2026-2027",
        starts_on: "2026-08-03",
        ends_on: "2027-06-10",
        is_current: true,
      },
    ],
    terms: [
      { id: "t1", year_id: "y", label: "Học kỳ 1", starts_on: "2026-08-03", ends_on: "2026-12-31" },
      { id: "t2", year_id: "y", label: "Học kỳ 2", starts_on: "2027-01-01", ends_on: "2027-06-10" },
    ],
  };

  it("without align: Quarter 4 is outside the hand-made year, its terms stay", () => {
    const { plan, ops } = planStructure(mbPyp, byHand, "2026-12-25");
    expect(plan.years[0]!.terms.map((t) => t.how)).toEqual([
      "create",
      "create",
      "create",
      "outside",
    ]);
    expect(ops.dropTerms).toEqual([]);
    expect(ops.yearDates).toEqual([]);
  });

  it("with align: the year takes ManageBac's dates, the hand-made terms go, all four quarters come", () => {
    const { plan, ops } = planStructure(mbPyp, byHand, "2026-12-25", true);
    expect(ops.yearDates).toEqual([{ id: "y", startsOn: "2026-08-10", endsOn: "2027-06-11" }]);
    expect(plan.years[0]).toMatchObject({
      how: "matched",
      dates: { from: "2026-08-10", to: "2027-06-11" },
      removeTerms: ["Học kỳ 1", "Học kỳ 2"],
    });
    expect(plan.years[0]!.terms.map((t) => t.how)).toEqual([
      "create",
      "create",
      "create",
      "create",
    ]);
    expect(ops.dropTerms.map((t) => t.id)).toEqual(["t1", "t2"]);
  });
});

describe("ManageBac calls stay under the proxy's timeout (K12-MB-2h)", () => {
  it("refuses to start a call past the deadline, and a 429 wait that would pass it", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      return { ok: false, status: 429, headers: new Headers({ "retry-after": "30" }) };
    }) as unknown as typeof fetch;
    await expect(
      mbClient("api.managebac.com", "t", f, 0, Date.now() - 1).get("/v2p3/x"),
    ).rejects.toThrow(/out of time/);
    expect(n).toBe(0);
    await expect(
      mbClient("api.managebac.com", "t", f, 0, Date.now() + 5000).get("/v2p3/x"),
    ).rejects.toThrow(/rate limited/);
    expect(n).toBe(1);
  });
});

describe("ManageBac students and parents (K12-MB-3b)", () => {
  const base = (over: Partial<StudentsState> = {}): StudentsState => ({
    programmes: new Map([["myp", "P"]]),
    currentYear: new Map([["P", "Y"]]),
    grades: new Map([["P|6", "G6"]]),
    ext: { student: new Map(), guardian: new Map(), class: new Map([["201", "cls-1"]]) },
    learners: new Set(),
    learnerCount: 0,
    k12Classes: new Map([["cls-1", { year: "Y", grade: "G6" }]]),
    roster: new Set(),
    enrolments: new Set(),
    homeroomMembers: new Set(),
    homerooms: new Map([["Y|G6", ["H1"]]]),
    emails: new Map(),
    roleOf: () => null,
    claims: new Set(),
    pending: false,
    cap: 2,
    ...over,
  });
  const st = (id: string, email: string, code = "myp") => ({
    id,
    name: `S ${id}`,
    email,
    birthday: "2014-10-24",
    gender: "male" as const,
    studentNo: `N${id}`,
    code,
    gradeNumber: 7,
  });
  const read = {
    students: [st("1", "a@x"), st("2", "b@x"), st("3", "c@x"), st("4", "d@x", "ps")],
    parents: [
      { id: "p1", name: "P One", email: "p@x", children: [{ id: "1", relationship: "Mother" }] },
    ],
    memberships: [
      { classId: "201", userId: "1" },
      { classId: "999", userId: "1" },
    ],
  };

  it("first run: students within the limit are added; parents wait for their children", () => {
    const { plan, ops } = planStudents(read, base());
    expect(ops.createLearners.map((x) => x.mbId)).toEqual(["1", "2"]);
    expect(plan.students.skipped).toEqual(
      expect.arrayContaining([
        { reason: "over_cap", n: 1 },
        { reason: "no_programme", n: 1 },
      ]),
    );
    expect(plan.guardians.waiting).toBe(1);
    expect(ops.createGuardians).toEqual([]);
    expect(ops.enrol).toEqual([]);
  });

  it("second run: records, the class, the parent with the child, a homeroom place", () => {
    const s = base({
      ext: {
        student: new Map([["1", "lrn-1"]]),
        guardian: new Map(),
        class: new Map([["201", "cls-1"]]),
      },
      learners: new Set(["lrn-1"]),
      learnerCount: 1,
    });
    const { plan, ops } = planStudents({ ...read, students: [st("1", "a@x")] }, s);
    expect(ops.profiles.map((x) => x.learner)).toEqual(["lrn-1"]);
    expect(ops.enrolments).toEqual([{ learner: "lrn-1", year: "Y", grade: "G6" }]);
    expect(ops.homeroomMembers).toEqual([{ learner: "lrn-1", year: "Y", homeroom: "H1" }]);
    expect(ops.enrol).toEqual([{ class: "cls-1", learners: ["lrn-1"] }]);
    expect(ops.createGuardians).toEqual([
      { mbId: "p1", name: "P One", email: "p@x", learners: ["lrn-1"] },
    ]);
    expect(plan.roster).toEqual({ learners: 1, classes: 1 });
  });

  it("an e-mail of a teacher is left out; an existing learner or parent is matched; claims only what is missing", () => {
    const roles: Record<string, "teacher" | "learner" | "guardian"> = {
      "tch-1": "teacher",
      "lrn-9": "learner",
      "gdn-1": "guardian",
    };
    const s = base({
      emails: new Map([
        ["a@x", "tch-1"],
        ["b@x", "lrn-9"],
        ["p@x", "gdn-1"],
      ]),
      roleOf: (p) => roles[p] ?? null,
      learners: new Set(["lrn-9"]),
      learnerCount: 1,
    });
    const { plan, ops } = planStudents(
      {
        students: [st("1", "a@x"), st("2", "b@x")],
        parents: [
          { id: "p1", name: "P", email: "p@x", children: [{ id: "2", relationship: null }] },
        ],
        memberships: [],
      },
      s,
    );
    expect(plan.students.skipped).toEqual([{ reason: "email_in_use", n: 1 }]);
    expect(ops.linkStudents).toEqual([{ mbId: "2", learner: "lrn-9" }]);
    expect(ops.linkGuardians).toEqual([{ mbId: "p1", guardian: "gdn-1" }]);
    expect(ops.claims).toEqual([{ guardian: "gdn-1", learners: ["lrn-9"] }]);
  });
});

describe("ManageBac photos and phones (K12-MB-3c)", () => {
  it("keeps only ManageBac's own avatar links, and phone numbers as digits", () => {
    expect(MB_AVATAR.exec("https://api.managebac.com/v2/avatars/123?x=1")?.[1]).toBe("123");
    expect(MB_AVATAR.exec("https://evil.example/v2/avatars/123")).toBeNull();
    expect(MB_AVATAR.exec("http://api.managebac.com/v2/avatars/123")).toBeNull();
    expect(phoneOf("+84 384 601 670")).toBe("+84384601670");
    expect(phoneOf("0384-601-670")).toBe("0384601670");
    expect(phoneOf("123")).toBeNull();
    expect(phoneOf(null)).toBeNull();
    expect(maskPhone("+84384601670")).toBe("•••• 670");
  });
});
