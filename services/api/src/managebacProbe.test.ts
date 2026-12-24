// K12-MB-0: the read-only ManageBac probe — GET only, counts and field names, never a person.
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs tool (no types)
import { all, client, holidaysOf, listOf, mapping, probe } from "../../../ops/managebac/probe.mjs";

const PEOPLE = ["Nguyễn Văn An", "an.nguyen@sna.edu.vn", "Tran Thi Mai", "mai@gmail.com"];
const today = new Date().toISOString().slice(0, 10);
const year = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
// a fake ManageBac v2p3: just the shapes the probe reads
const routes: Record<string, unknown> = {
  "/v2p3/auth/permissions": {
    permissions: { students: ["index", "show"], classes: ["index", "show", "update"] },
  },
  "/v2p3/school": { school: { name: "SNA", country: "VN", programs: ["myp"] } },
  "/v2p3/school/grades": {
    school: {
      programs: [
        {
          code: "myp",
          name: "IB MYP",
          grades: [
            { label: "MYP 1", grade_number: 6 },
            { label: "MYP 2", grade_number: 7 },
          ],
        },
        { code: "cp", name: "IBCP", grades: [] },
      ],
    },
  },
  "/v2p3/school/academic-years": {
    academic_years: [
      {
        id: 7,
        program_code: "myp",
        name: "2026-2027",
        starts_on: year(-100),
        ends_on: year(150),
        academic_terms: [{ name: "S1", starts_on: year(-100), ends_on: year(20) }],
      },
    ],
    meta: { total_pages: 1 },
  },
  "/v2p3/school/programs/myp/academic-years/7/calendar": {
    calendar: {
      start_date: "2027-01-04",
      end_date: "2027-01-12",
      calendar_type: "rotation",
      rotation_cycle: 6,
      ignore_holidays: false,
      days_off: [0, 6],
      dates: [
        { date: "2027-01-04", rotation_day: 1 },
        { date: "2027-01-05", rotation_day: 2 },
        { date: "2027-01-08", rotation_day: 3 },
        { date: "2027-01-11", rotation_day: 4 },
        { date: "2027-01-12", rotation_day: 5 },
      ],
    },
  },
  "/v2p3/school/academic-years/7/attendance_categories": {
    attendance_categories: [
      { status: "present", label: "Present", abbreviation: "P", enabled: true },
      { status: "absent", label: "Absent", abbreviation: "A", enabled: true },
      { status: "late", label: "Late", abbreviation: "L", enabled: true },
      { status: "absent", label: "Sick", abbreviation: "S", enabled: true },
      { status: "absent", label: "School trip", abbreviation: "T", enabled: true },
    ],
  },
  "/v2p3/school/subjects": { subjects: [{ id: 1, name: "Mathematics" }] },
  "/v2p3/year-groups": {
    year_groups: [{ id: 11, name: "MYP 1A", program_code: "myp", student_ids: [1, 2] }],
    meta: { total_pages: 1 },
  },
  "/v2p3/year-groups/11/advisors": { advisors: [{ teacher_id: 9, roles: ["HR"] }] },
  "/v2p3/classes": {
    classes: [
      {
        id: 21,
        name: "MYP 1 Maths",
        program_code: "myp",
        grade_number: 6,
        subject_id: 1,
        teachers: [{ teacher_id: 9 }],
      },
    ],
    meta: { total_pages: 1 },
  },
  "/v2p3/classes/21/timetable": {
    timetable: {
      academic_years: [
        {
          start_date: year(-100),
          end_date: year(150),
          slots: [
            { day: 1, period: 2, location: "R101", enabled: true },
            { day: 4, period: 6, location: "Lab", enabled: true },
          ],
        },
      ],
    },
  },
  "/v2p3/year-groups/11/homeroom/attendance/date/2026-12-23": {
    students: [
      { id: 1, name: PEOPLE[0], email: PEOPLE[1], status: "present" },
      { id: 2, name: PEOPLE[2], status: "absent" },
    ],
  },
  "/v2p3/classes/21/attendance/date/2026-12-23": { attendance: { "1": [] } },
  "/v2p3/students": {
    students: [{ id: 1, first_name: PEOPLE[0], email: PEOPLE[1] }],
    meta: { total_count: 312 },
  },
  "/v2p3/teachers": { teachers: [{ id: 9, email: PEOPLE[3] }], meta: { total_count: 40 } },
  "/v2p3/parents": { parents: [{ id: 5, email: PEOPLE[3] }], meta: { total_count: 500 } },
  "/v2p3/memberships": { memberships: [{ id: 3 }], meta: { total_count: 2400 } },
};
const calls: { url: string; method: string; token: string }[] = [];
const fakeFetch = (async (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => {
  calls.push({ url, method: init.method, token: init.headers["auth-token"]! });
  const path = new URL(url).pathname;
  const body = routes[path];
  return {
    ok: body !== undefined,
    status: body === undefined ? 404 : 200,
    headers: new Headers(),
    json: async () => body,
  };
}) as unknown as typeof fetch;

describe("ManageBac probe (K12-MB-0)", () => {
  it("only GETs /v2p3/ paths with the token in a header", async () => {
    const c = client({
      host: "api.managebac.com",
      token: "secret-t",
      fetchFn: fakeFetch,
      pauseMs: 0,
    });
    await expect(c.mbGet("/v1/students")).rejects.toThrow(/refused/);
    const r = await probe(c.mbGet, { sample: 5, date: "2026-12-23" });
    expect(
      calls.every((x) => x.method === "GET" && x.url.startsWith("https://api.managebac.com/v2p3/")),
    ).toBe(true);
    expect(calls.every((x) => x.token === "secret-t" && !x.url.includes("secret-t"))).toBe(true);
    // counts and field names, never a person
    const text = JSON.stringify(r);
    for (const p of PEOPLE) expect(text).not.toContain(p);
    expect(text).not.toContain("secret-t");
    expect(r.people.students).toEqual({ total: 312, fields: ["email", "first_name", "id"] });
    expect(r.homeroomAttendance).toMatchObject({ rows: 2, byStatus: { present: 1, absent: 1 } });
    expect(r.token).toEqual({ status: 200, grants: 5, writeGrants: 1 });
    expect(r.notes[0]).toMatch(/read-only token/);
    expect(r.calendars[0]).toMatchObject({
      rotationCycle: 6,
      rotationDays: [1, 5],
      holidays: [{ from: "2027-01-06", to: "2027-01-07" }],
    });
    expect(r.timetable).toMatchObject({ slots: 2, days: [1, 4], periods: [2, 6], rooms: 2 });
    const m = mapping(r);
    expect(m).toEqual(
      expect.arrayContaining([
        ["fits", "programme", "myp (2 grades) → OGC preset ib_myp"],
        ["gap", "programme", "cp (0 grades) → OGC preset other"],
        ["fits", "calendar", 'myp: rotation of 6 days → OGC timetable cycle "rotation", 6 days'],
        expect.arrayContaining(["gap", "attendance"]),
      ]),
    );
    expect(today).toBeTruthy();
  });

  it("follows pages and finds holidays between school days", async () => {
    let n = 0;
    const paged = (async () => {
      n++;
      return { __status: undefined, things: [n], meta: { total_pages: 3 } };
    }) as unknown as (p: string) => Promise<{ things: number[] }>;
    expect((await all(paged, "/v2p3/things", "things")).list).toEqual([1, 2, 3]);
    expect(
      holidaysOf({
        start_date: "2027-02-01",
        end_date: "2027-02-12",
        dates: [
          { date: "2027-02-01", rotation_day: 1 },
          { date: "2027-02-12", rotation_day: 2 },
        ],
      }),
    ).toEqual([{ from: "2027-02-02", to: "2027-02-11" }]);
  });

  it("reads years grouped by programme, and one failing section does not stop the others", async () => {
    const saved = { ...routes };
    routes["/v2p3/school/academic-years"] = {
      academic_years: {
        myp: {
          academic_years: [
            {
              id: 7,
              name: "2026-2027",
              starts_on: year(-100),
              ends_on: year(150),
              academic_terms: [],
            },
          ],
        },
        diploma: [{ id: 8, name: "2018-2019", starts_on: "2018-08-01", ends_on: "2019-06-30" }],
      },
      meta: { total_pages: 1 },
    };
    routes["/v2p3/classes/21/timetable"] = null as unknown as object; // breaks the timetable section
    const c = client({ host: "api.managebac.com", token: "t", fetchFn: fakeFetch, pauseMs: 0 });
    const r = await probe(c.mbGet, { sample: 5, date: "2026-12-23" });
    Object.assign(routes, saved);
    // the programme comes from the group's key, so the calendar of the current year is read
    expect(r.years.map((y: { programme: string; name: string }) => [y.programme, y.name])).toEqual([
      ["myp", "2026-2027"],
      ["diploma", "2018-2019"],
    ]);
    expect(r.calendars).toEqual([expect.objectContaining({ programme: "myp", rotationCycle: 6 })]);
    expect(Object.keys(r.errors)).toEqual(["timetable"]);
    expect(r.errors.timetable.last.path).toBe("/v2p3/classes/:id/timetable");
    expect(r.people.students.total).toBe(312); // later sections still ran
    expect(listOf({ a: [1, 2], b: { id: 3 } })).toEqual([1, 2, { id: 3 }]);
  });
});
