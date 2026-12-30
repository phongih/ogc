// K12-1 (ADR-084): the School page — the package gate, the read-only teacher view, and a year's
// students with their second programme.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CriteriaView,
  PlansView,
  QaCompliance,
  ReportCard,
  ReportLearners,
  ReportPeriod,
  HomeroomDay,
  PeoplePlan,
  TimetableImportResult,
  SchoolOverview,
  SchoolYearDetail,
  StructurePlan,
  TimetableView,
} from "@ogc/contracts";
import { QA_PERIOD_THRESHOLDS, QA_THRESHOLDS } from "@ogc/contracts";
import { I18nProvider } from "../i18n";
import { ApiError, platformApi } from "./client";
import { advisorRolesFor, SchoolPage } from "./school";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Phong",
  role: "staff" as "staff" | "teacher",
  orgAdmin: false,
}));
vi.mock("./App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => {
  vi.restoreAllMocks();
  session.role = "staff";
  localStorage.clear();
});

const G6 = "g6";
const overview: SchoolOverview = {
  programmes: [
    {
      id: "p1",
      preset: "gdpt_lower",
      kind: "core",
      name: "THCS (GDPT 2018)",
      grades: [
        { id: G6, number: 6, label: "Lớp 6" },
        { id: "g7", number: 7, label: "Lớp 7" },
      ],
    },
  ],
  years: [
    {
      id: "y1",
      programmeId: "p1",
      label: "2026-2027",
      startsOn: "2026-09-05",
      endsOn: "2027-05-31",
      current: true,
      terms: [],
      students: 1,
      promotedTo: null,
    },
  ],
  subjects: [
    {
      id: "s1",
      programmeId: "p1",
      name: "Toán",
      group: "Bắt buộc",
      grades: [6, 7],
      source: "gdpt2018",
      active: true,
      coreSubjectId: null,
      standards: 2,
    },
  ],
  teachers: [{ id: "t1", name: "Tara" }],
  learnerCap: 400,
  learners: 12,
  canManage: true,
};
const year: SchoolYearDetail = {
  year: overview.years[0]!,
  programme: overview.programmes[0]!,
  students: [
    {
      learnerId: "l1",
      name: "Linh",
      gradeId: G6,
      status: "active",
      homeroomId: null,
      advisors: [],
      alsoIn: ["IB MYP"],
    },
  ],
  homerooms: [],
  classes: [],
  available: [{ learnerId: "l2", name: "Minh" }],
  unlinkedClasses: [],
  canManage: true,
};
const renderAt = (path: string) =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <SchoolPage />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("School page", () => {
  it("a school without the K-12 package is told so", async () => {
    vi.spyOn(platformApi, "school").mockRejectedValue(
      new ApiError(404, { error: "no_k12_package" }),
    );
    renderAt("/school");
    expect(await screen.findByText(/K-12 package|gói K-12/)).toBeTruthy();
  });

  it("a teacher reads programmes and subjects, without the student tabs", async () => {
    session.role = "teacher";
    vi.spyOn(platformApi, "school").mockResolvedValue({ ...overview, canManage: false });
    renderAt("/school");
    expect(await screen.findByText("THCS (GDPT 2018)")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Year-end promotion|Lên lớp cuối năm/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Add|Thêm)$/ })).toBeNull();
  });

  it("staff see a year's students, their second programme, and enrol more", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    vi.spyOn(platformApi, "schoolYear").mockResolvedValue(year);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, added: 1 });
    renderAt("/school?tab=students");
    expect(await screen.findByText("Linh")).toBeTruthy();
    expect(screen.getByText(/IB MYP/)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Minh" }));
    await userEvent.click(screen.getByRole("button", { name: /Enrol 1|Ghi danh 1/ }));
    expect(write).toHaveBeenCalledWith(session, "/years/y1/enrol", {
      learnerIds: ["l2"],
      gradeId: G6,
    });
  });

  it("IB programmes use their advisors (IB-1: the IB Manager's roles)", () => {
    expect(advisorRolesFor("ib_dp")).toEqual(["homeroom", "cas", "ee", "tok"]);
    expect(advisorRolesFor("ib_myp")).toEqual(["homeroom", "ce", "cp", "pp"]);
    expect(advisorRolesFor("ib_pyp")).toEqual(["homeroom", "exhibition"]);
    expect(advisorRolesFor("gdpt_upper")).toEqual(["homeroom"]);
  });

  it("K12-1b: the Standards tab lists a subject's standards and a teacher proposes a link", async () => {
    session.role = "teacher";
    const two: SchoolOverview = {
      ...overview,
      canManage: false,
      programmes: [
        ...overview.programmes,
        {
          id: "p2",
          preset: "integrated",
          kind: "enrichment",
          name: "Tích hợp",
          grades: [{ id: "i6", number: 6, label: "Lớp 6" }],
        },
      ],
      subjects: [
        ...overview.subjects,
        {
          id: "s2",
          programmeId: "p2",
          name: "Toán (tiếng Anh)",
          group: "Tích hợp",
          grades: [6],
          source: "school",
          active: true,
          coreSubjectId: "s1",
          standards: 1,
        },
      ],
    };
    const std = (id: string, subjectId: string, code: string, description: string) => ({
      id,
      subjectId,
      grade: 6,
      code,
      description,
      topic: "",
      framework: "moet2018" as const,
      source: "school" as const,
      active: true,
    });
    vi.spyOn(platformApi, "school").mockResolvedValue(two);
    vi.spyOn(platformApi, "schoolStandards").mockImplementation(async (_s, subjectId) => ({
      subjectId,
      standards:
        subjectId === "s2"
          ? [std("a", "s2", "INT-M6-01", "Use set notation in English")]
          : [std("b", "s1", "MOET2018-T6-SDS-01", "Sử dụng được thuật ngữ tập hợp")],
      links: [],
      linked: [],
      canManage: false,
      canPropose: true,
      canLoadMoet: subjectId === "s1",
    }));
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, id: "l1" });
    renderAt("/school?tab=standards&subject=s2");
    expect(await screen.findByText("Use set notation in English")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Load MOET|Nạp yêu cầu/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Link…|Gắn…/ }));
    // the core subject it extends is offered first
    await userEvent.selectOptions(
      await screen.findByRole("listbox", { name: /Standard|Chuẩn/ }),
      "b",
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Propose the link|Đề xuất liên kết/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "/standard-links", {
      fromId: "a",
      toId: "b",
      relation: "equivalent",
    });
  });

  it("Subjects: one programme at a time; an IB programme without subjects gets its usual ones", async () => {
    const ib: SchoolOverview = {
      ...overview,
      programmes: [
        ...overview.programmes,
        { id: "p3", preset: "ib_myp", kind: "core", name: "IB MYP", grades: [] },
      ],
    };
    vi.spyOn(platformApi, "school").mockResolvedValue(ib);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, added: 10 });
    renderAt("/school?tab=subjects");
    expect(await screen.findByText("Toán")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: /IB MYP/ }));
    expect(screen.queryByText("Toán")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /Add the 10 usual subjects|Thêm 10 môn/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "/programmes/p3/subjects/preset", {});
  });

  it("K12-1c: the coverage matrix shows one square per standard and the gaps; a lesson gets a standard", async () => {
    const withStd: SchoolOverview = {
      ...overview,
      subjects: [{ ...overview.subjects[0]!, standards: 2 }],
    };
    vi.spyOn(platformApi, "school").mockResolvedValue(withStd);
    const std = (id: string, code: string) => ({
      id,
      subjectId: "s1",
      grade: 6,
      code,
      description: `desc ${code}`,
      topic: "",
      framework: "moet2018" as const,
      source: "moet2018" as const,
      active: true,
    });
    vi.spyOn(platformApi, "schoolCoverage").mockResolvedValue({
      subjectId: "s1",
      grades: [{ number: 6, label: "Lớp 6" }],
      rows: [
        { standard: std("a", "T6-01"), lessons: 1, questions: 2, courses: ["A2 Everyday"] },
        { standard: std("b", "T6-02"), lessons: 0, questions: 0, courses: [] },
      ],
      total: 2,
      covered: 1,
      repeated: 0,
    });
    renderAt("/school?tab=matrix&m=coverage");
    const squares = await screen.findAllByRole("listitem");
    expect(squares.map((x) => x.getAttribute("title"))).toEqual([
      expect.stringContaining("T6-01"),
      expect.stringContaining("T6-02"),
    ]);
    await userEvent.click(screen.getByRole("checkbox", { name: /not taught yet|chưa dạy/i }));
    expect(screen.queryByText("desc T6-01")).toBeNull();
    expect(screen.getByText("desc T6-02")).toBeTruthy();
  });

  it("K12-1c: linking a standard to a question of a course", async () => {
    const withStd: SchoolOverview = {
      ...overview,
      subjects: [{ ...overview.subjects[0]!, standards: 1 }],
    };
    vi.spyOn(platformApi, "school").mockResolvedValue(withStd);
    vi.spyOn(platformApi, "schoolContent").mockResolvedValue({
      courses: [
        { ref: "CS-A2", title: "A2 Everyday", level: "A2", lessons: 1, links: 0, canEdit: true },
      ],
    });
    vi.spyOn(platformApi, "schoolContentOf").mockResolvedValue({
      course: { ref: "CS-A2", title: "A2 Everyday", level: "A2" },
      from: "published",
      lessons: [
        { id: "l1", title: "Sets", blocks: [{ id: "q1", kind: "quiz", label: "Which is a set?" }] },
      ],
      links: [],
      canEdit: true,
    });
    vi.spyOn(platformApi, "schoolStandards").mockResolvedValue({
      subjectId: "s1",
      standards: [
        {
          id: "a",
          subjectId: "s1",
          grade: 6,
          code: "T6-01",
          description: "Tập hợp",
          topic: "",
          framework: "moet2018",
          source: "moet2018",
          active: true,
        },
      ],
      links: [],
      linked: [],
      canManage: true,
      canPropose: true,
      canLoadMoet: true,
    });
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true });
    renderAt("/school?tab=matrix&m=link");
    expect(await screen.findByText("Which is a set?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^(Link…|Gắn…)$/ }));
    await userEvent.selectOptions(
      await screen.findByRole("listbox", { name: /Standard|Chuẩn/ }),
      "a",
    );
    await userEvent.click(screen.getByRole("button", { name: /^(Link|Gắn|Liên kết)$/ }));
    expect(write).toHaveBeenCalledWith(session, "/content/link", {
      course: "CS-A2",
      lesson: "l1",
      block: "q1",
      standard: "a",
    });
  });

  it("K12-2a: the timetable grid shows lessons and clashes; placing a class refused for a clash can go anyway", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    const tv: TimetableView = {
      programme: { id: "p1", name: "THCS (GDPT 2018)" },
      years: [
        {
          id: "y1",
          label: "2026-2027",
          current: true,
          startsOn: "2026-09-05",
          endsOn: "2027-05-31",
        },
      ],
      yearId: "y1",
      periods: [
        { id: "pe1", label: "Tiết 1", startsAt: "07:30", endsAt: "08:15", kind: "lesson" },
        { id: "br", label: "Ra chơi", startsAt: "08:15", endsAt: "08:30", kind: "break" },
        { id: "pe2", label: "Tiết 2", startsAt: "08:30", endsAt: "09:15", kind: "lesson" },
      ],
      holidays: [],
      timetables: [],
      timetable: {
        id: "tt1",
        yearId: "y1",
        label: "Học kỳ 1",
        cycle: "weekly",
        weekdays: [1, 2, 3, 4, 5],
        cycleDays: 5,
        startsOn: "2026-09-05",
        endsOn: "2027-01-15",
        generatedAt: null,
        sessions: 0,
        slots: 2,
      },
      slots: [
        { day: 1, periodId: "pe1", classId: "c1", room: "P.201" },
        { day: 1, periodId: "pe1", classId: "c2", room: null },
      ],
      classes: [
        {
          classId: "c1",
          name: "6A1 Toán",
          subject: "Toán",
          grade: "Lớp 6",
          teacherIds: ["t1"],
          room: null,
          learners: 30,
        },
        {
          classId: "c2",
          name: "6A2 Toán",
          subject: "Toán",
          grade: "Lớp 6",
          teacherIds: ["t1"],
          room: null,
          learners: 28,
        },
        {
          classId: "c3",
          name: "6A1 Văn",
          subject: "Ngữ văn",
          grade: "Lớp 6",
          teacherIds: ["t2"],
          room: null,
          learners: 30,
        },
      ],
      teachers: [
        { id: "t1", name: "Tara" },
        { id: "t2", name: "Ben" },
      ],
      clashes: [{ day: 1, periodId: "pe1", kind: "teacher", what: "Tara", classIds: ["c1", "c2"] }],
      schoolDays: 88,
      canManage: true,
    };
    tv.timetables = [tv.timetable!];
    vi.spyOn(platformApi, "schoolTimetable").mockResolvedValue(tv);
    const write = vi
      .spyOn(platformApi, "schoolWrite")
      .mockResolvedValueOnce({
        ok: false,
        reason: "clash",
        clashes: [{ day: 2, periodId: "pe2", kind: "student", what: "30", classIds: ["c1", "c3"] }],
      })
      .mockResolvedValueOnce({ ok: true });
    renderAt("/school?tab=timetable");
    expect(await screen.findByText(/6A1 Toán · P\.201/)).toBeTruthy();
    expect(
      screen.getByText(
        /Tara (teaches two classes at once|dạy hai lớp cùng lúc): 6A1 Toán · 6A2 Toán/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("88")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: /(Add a class on|Thêm lớp vào) (Tue|Thứ 3) Tiết 2/ }),
    );
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /(Class for|Lớp cho) (Tue|Thứ 3) Tiết 2/ }),
      "c3",
    );
    await userEvent.click(screen.getByRole("button", { name: /^(Place|Xếp)$/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/timetable/slot", {
      timetable: "tt1",
      day: 2,
      period: "pe2",
      class: "c3",
    });
    expect(
      await screen.findByText(/30 (students are in both|học sinh học cả hai lớp)/),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^(Place anyway|Vẫn xếp)$/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/timetable/slot", {
      timetable: "tt1",
      day: 2,
      period: "pe2",
      class: "c3",
      force: true,
    });
  });

  it("K12-2b: the form teacher marks the homeroom; the day's lessons show the subject teachers' marks", async () => {
    session.role = "teacher";
    vi.spyOn(platformApi, "school").mockResolvedValue({ ...overview, canManage: false });
    const hr = {
      id: "h1",
      name: "6A1",
      yearId: "y1",
      year: "2026-2027",
      programme: "THCS (GDPT 2018)",
      teacher: "Tara",
      members: 2,
      mine: true,
    };
    const day: HomeroomDay = {
      homerooms: [hr],
      homeroom: hr,
      date: "2026-12-23",
      dayOff: null,
      periods: [
        { id: "pe1", label: "Tiết 1", startsAt: "07:30" },
        { id: "pe2", label: "Tiết 2", startsAt: "08:30" },
      ],
      students: [
        {
          learnerId: "l1",
          name: "An",
          mark: null,
          note: null,
          excuse: false,
          periods: [{ periodId: "pe1", className: "6A1 Toán", mark: "absent" }],
        },
        { learnerId: "l2", name: "Bình", mark: null, note: null, excuse: true, periods: [] },
      ],
      canMark: true,
    };
    vi.spyOn(platformApi, "schoolHomeroomDay").mockResolvedValue(day);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, marked: 2 });
    renderAt("/school?tab=homeroom-attendance");
    expect(await screen.findByText("An")).toBeTruthy();
    expect(screen.getByText("V")).toBeTruthy(); // An was absent from period 1
    const an = screen.getByRole("radiogroup", { name: /An/ });
    await userEvent.click(within(an).getByRole("radio", { name: /^(Absent|Vắng)$/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /(Note for|Ghi chú cho) An/ }), "ốm");
    await userEvent.click(
      screen.getByRole("button", { name: /(Everyone else present|Còn lại có mặt hết)/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: /^(Save attendance|Lưu điểm danh)$/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "/homeroom-attendance", {
      homeroom: "h1",
      date: "2026-12-23",
      marks: [
        { learner: "l1", mark: "absent", note: "ốm" },
        { learner: "l2", mark: "excused" },
      ],
    });
  });

  it("K12-MB-1: a token that can write is refused; the structure is previewed before it is imported", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    const view = {
      connected: false,
      host: null,
      school: null,
      grants: 0,
      setAt: null,
      lastImport: null,
      lastPeople: null,
      centers: [{ id: "c1", name: "Campus" }],
      canConnect: true,
      canImport: true,
      secretsReady: true,
    };
    const get = vi.spyOn(platformApi, "schoolManagebac").mockResolvedValue(view);
    const connect = vi
      .spyOn(platformApi, "managebacConnect")
      .mockResolvedValueOnce({ ok: false, reason: "token_can_write", writes: 12 });
    renderAt("/school?tab=managebac");
    await userEvent.type(
      await screen.findByLabelText(/^(Read-only token|Token chỉ đọc)$/),
      "a-token-that-can-write",
    );
    await userEvent.click(screen.getByRole("button", { name: /^(Test and save|Thử và lưu)$/ }));
    expect(connect).toHaveBeenCalledWith(session, "api.managebac.com", "a-token-that-can-write");
    expect(
      await screen.findByText(/(can also change ManageBac|còn sửa được dữ liệu ManageBac)/),
    ).toBeTruthy();
    // connected: preview, then import
    get.mockResolvedValue({
      ...view,
      connected: true,
      school: "SNA",
      grants: 70,
      host: "api.managebac.com",
      setAt: "2026-12-24T07:00:00Z",
    });
    const plan: StructurePlan = {
      at: "2026-12-24T07:10:00Z",
      applied: false,
      school: "SNA",
      programmes: [
        { code: "myp", name: "IB MYP", preset: "ib_myp", ogc: "IB MYP", how: "matched" },
      ],
      years: [
        {
          code: "myp",
          name: "August 2026 – June 2027",
          startsOn: "2026-08-10",
          endsOn: "2027-06-11",
          ogc: "2026-2027",
          how: "matched",
          terms: [
            { name: "First Semester", startsOn: "2026-10-05", endsOn: "2027-01-01", how: "create" },
          ],
          holidays: [{ from: "2027-02-01", to: "2027-02-12", how: "create" }],
        },
      ],
      subjects: [{ code: "myp", name: "Robotics", group: "Design", how: "create" }],
      counts: { years: 0, terms: 1, holidays: 1, subjects: 1, linked: 2 },
    };
    const write = vi
      .spyOn(platformApi, "schoolWrite")
      .mockResolvedValueOnce({ ok: true, structure: plan })
      .mockResolvedValueOnce({ ok: true, structure: { ...plan, applied: true } });
    cleanup();
    renderAt("/school?tab=managebac");
    await userEvent.click(
      (await screen.findAllByRole("button", { name: /^(Preview|Xem trước)$/ }))[0]!,
    ); // the structure card
    expect(write).toHaveBeenCalledWith(session, "/managebac/structure", { apply: false, align: false });
    expect(await screen.findByText("Robotics")).toBeTruthy();
    expect(screen.getByText(/(nothing is changed yet|chưa thay đổi gì)/)).toBeTruthy();
    await userEvent.click(screen.getAllByRole("button", { name: /^(Import|Nhập)$/ })[0]!);
    expect(write).toHaveBeenLastCalledWith(session, "/managebac/structure", { apply: true, align: false });
    expect(await screen.findByText(/(Imported|Đã nhập lúc)/)).toBeTruthy();
  });

  it("K12-MB-2a: teachers and classes are previewed, imported, and the queue is waited for", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    vi.spyOn(platformApi, "schoolManagebac").mockResolvedValue({
      connected: true,
      host: "api.managebac.com",
      school: "SNA",
      grants: 70,
      setAt: "2026-12-24T07:00:00Z",
      lastImport: null,
      lastPeople: null,
      centers: [{ id: "c1", name: "Campus" }],
      canConnect: true,
      canImport: true,
      secretsReady: true,
    });
    const people: PeoplePlan = {
      at: "2026-12-24T09:00:00Z",
      applied: false,
      center: { id: "c1", name: "Campus" },
      teachers: { linked: 0, matched: 3, invite: 120, waiting: 0, staff: ["Phong"] },
      classes: {
        linked: 0,
        waiting: 0,
        create: 296,
        attach: 0,
        coTeachers: 0,
        setTeacher: 0,
        skipped: { noSubject: 8, pastYear: 7, noProgramme: 0 },
        byProgramme: [{ programme: "ib_myp", classes: 138 }],
      },
      homerooms: { create: 15, linked: 0, teacher: 14, skipped: 0 },
      pending: false,
      queued: 0,
      failed: 0,
    };
    const write = vi
      .spyOn(platformApi, "schoolWrite")
      .mockResolvedValueOnce({ ok: true, people })
      .mockResolvedValueOnce({
        ok: true,
        people: { ...people, applied: true, queued: 416, pending: true },
      });
    renderAt("/school?tab=managebac");
    await screen.findByText(/(Teachers, classes and homerooms|Giáo viên, lớp và lớp chủ nhiệm)/);
    await userEvent.click(screen.getAllByRole("button", { name: /^(Preview|Xem trước)$/ })[1]!);
    expect(write).toHaveBeenCalledWith(session, "/managebac/people", {
      apply: false,
      center: "c1",
    });
    expect(await screen.findByText(/IB MYP: 138/)).toBeTruthy();
    expect(
      screen.getByText(/(not made teachers|không được tạo thành giáo viên): Phong/),
    ).toBeTruthy();
    await userEvent.click(screen.getAllByRole("button", { name: /^(Import|Nhập)$/ })[1]!);
    expect(write).toHaveBeenLastCalledWith(session, "/managebac/people", {
      apply: true,
      center: "c1",
    });
    expect(
      await screen.findByText(/(still creating people and classes|vẫn đang tạo người và lớp)/),
    ).toBeTruthy();
  });

  it("MB-2i: people who teach no class default to staff (Basic) and are invited by choice", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    vi.spyOn(platformApi, "schoolManagebac").mockResolvedValue({
      connected: true,
      host: "api.managebac.com",
      school: "SNA",
      grants: 70,
      setAt: "2026-12-24T07:00:00Z",
      lastImport: null,
      lastPeople: null,
      centers: [{ id: "c1", name: "Campus" }],
      canConnect: true,
      canImport: true,
      secretsReady: true,
    });
    const people: PeoplePlan = {
      at: "2026-12-27T09:00:00Z",
      applied: false,
      center: { id: "c1", name: "Campus" },
      teachers: { linked: 5, matched: 0, invite: 0, waiting: 0, staff: [] },
      classes: {
        linked: 1,
        waiting: 0,
        create: 0,
        attach: 0,
        coTeachers: 0,
        setTeacher: 0,
        skipped: { noSubject: 0, pastYear: 0, noProgramme: 0 },
        byProgramme: [],
      },
      homerooms: { create: 0, linked: 1, teacher: 0, skipped: 0 },
      pending: false,
      queued: 0,
      failed: 0,
      unassigned: {
        count: 2,
        skipped: 0,
        people: [
          { mbId: "13", name: "Person A", email: "a@school.example" },
          { mbId: "14", name: "Person B", email: "b@school.example" },
        ],
      },
    };
    const write = vi
      .spyOn(platformApi, "schoolWrite")
      .mockResolvedValueOnce({ ok: true, people })
      .mockResolvedValueOnce({ ok: true, staff: 1, teachers: 1, skipped: 0, failed: 0 })
      .mockResolvedValue({ ok: true, people: { ...people, unassigned: { count: 0, skipped: 0, people: [] } } });
    renderAt("/school?tab=managebac");
    await screen.findByText(/(Teachers, classes and homerooms|Giáo viên, lớp và lớp chủ nhiệm)/);
    await userEvent.click(screen.getAllByRole("button", { name: /^(Preview|Xem trước)$/ })[1]!);
    await screen.findByText("Person A");
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /Person B/ }),
      "teacher",
    );
    await userEvent.click(screen.getByRole("button", { name: /^(Invite|Mời)$/ }));
    expect(write).toHaveBeenCalledWith(session, "/managebac/unassigned", {
      center: "c1",
      choices: [
        { mbId: "13", as: "staff" },
        { mbId: "14", as: "teacher" },
      ],
    });
  });

  it("CP-1: criteria by subject group; MYP criteria in one step; a criterion added", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    const view: CriteriaView = {
      programmeId: "p1",
      preset: "ib_myp",
      mypPreset: true,
      subjects: [
        {
          id: "s1",
          name: "English",
          group: "Language and literature",
          grades: [6],
          canEdit: true,
          criteria: [
            { id: "c1", subjectId: "s1", code: "A", name: "Analysing", scale: "myp_0_8", sort: 0, source: "ib_myp" },
          ],
        },
        { id: "s2", name: "Robotics", group: "Design", grades: [6], canEdit: false, criteria: [] },
      ],
    };
    vi.spyOn(platformApi, "schoolCriteria").mockResolvedValue(view);
    const write = vi
      .spyOn(platformApi, "schoolWrite")
      .mockResolvedValueOnce({ ok: true, added: 4, subjects: 1, unmatched: ["Extra"] })
      .mockResolvedValue({ ok: true, id: "c2" });
    renderAt("/school?tab=criteria");
    expect(await screen.findByText("A · Analysing")).toBeTruthy();
    expect(screen.getByText("Design")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /(Add MYP criteria|Thêm tiêu chí MYP)/ }));
    expect(write).toHaveBeenCalledWith(session, "/criteria/myp-preset", { programmeId: "p1" });
    expect(await screen.findByText(/Extra/)).toBeTruthy();
    // only the subject the caller leads can be changed
    const adds = screen.getAllByRole("button", { name: /(\+ Criterion|\+ Tiêu chí)/ });
    expect(adds).toHaveLength(1);
    await userEvent.click(adds[0]!);
    await userEvent.type(screen.getByRole("textbox", { name: /(Criterion name|Tên tiêu chí)/ }), "Organizing");
    await userEvent.click(screen.getByRole("button", { name: /^(Add|Thêm)$/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/criteria", {
      subjectId: "s1",
      code: "B",
      name: "Organizing",
      scale: "myp_0_8",
    });
  });

  it("CP-2: year plans by subject and grade; the frame and the plan's checks; approve", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    const view: PlansView = {
      yearId: "y1",
      programmeId: "p1",
      yearLabel: "2026-2027",
      current: true,
      rows: [{ subjectId: "s1", subject: "Maths", group: "Mathematics", gradeId: "g1", grade: "MYP 1" }],
      frames: [
        {
          id: "f1",
          subjectId: "s1",
          gradeId: "g1",
          unitsMin: 4,
          unitsMax: 6,
          weeks: 30,
          summativeMin: 2,
          standardsPct: null,
          submitBy: "2026-09-15",
          approveBy: null,
          note: null,
        },
      ],
      plans: [
        {
          id: "pl1",
          subjectId: "s1",
          gradeId: "g1",
          courseRef: "CS-1",
          courseTitle: "MYP 1 Maths 2026",
          state: "submitted",
          teaching: false,
          submittedBy: "Ben",
          submittedAt: "2026-09-10T00:00:00Z",
          decidedBy: null,
          decidedAt: null,
          returnNote: null,
          check: {
            units: { n: 3, min: 4, max: 6, ok: false },
            weeks: { n: 30, target: 30, ok: true },
            criteria: [{ id: "c1", code: "A", name: "Knowing", n: 2, min: 2, ok: true }],
            standards: { covered: 0, total: 0, pct: null, target: null, ok: null },
            late: { submit: false, approve: false },
          },
          classes: 2,
          following: 0,
        },
      ],
      courses: [{ ref: "CS-1", title: "MYP 1 Maths 2026", subjectId: "s1", gradeId: "g1", ownerName: "Ben" }],
      canFrame: true,
      canPlan: ["s1"],
    };
    vi.spyOn(platformApi, "schoolPlans").mockResolvedValue(view);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, following: 2 });
    renderAt("/school?tab=plans");
    expect(await screen.findByText(/(1 of 3 checks to fix|1\/3 mục cần sửa)/)).toBeTruthy();
    expect(screen.getByText(/(4–6 units|4–6 unit)/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Maths/ }));
    expect(screen.getByText(/(Units: 3|Số unit: 3)/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^(Approve|Duyệt)$/ }));
    expect(write).toHaveBeenCalledWith(session, "/plans/pl1", { action: "approve" });
  });

  it("CP-2b: a plan from this year's ManageBac units (this year's ticked)", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    vi.spyOn(platformApi, "schoolPlans").mockResolvedValue({
      yearId: "y1",
      programmeId: "p1",
      yearLabel: "2026-2027",
      current: true,
      rows: [{ subjectId: "s1", subject: "Sciences", group: "Sciences", gradeId: "g1", grade: "MYP 1" }],
      frames: [],
      plans: [],
      courses: [],
      canFrame: false,
      canPlan: ["s1"],
    });
    vi.spyOn(platformApi, "schoolMbPlanUnits").mockResolvedValue({
      units: [
        { id: "u1", title: "Cells", weeks: 6, startsOn: "2026-09-01", classes: 2, planned: true, thisYear: true },
        { id: "u2", title: "Old unit", weeks: 4, startsOn: "2019-09-01", classes: 0, planned: true, thisYear: false },
      ],
    });
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, id: "pl1" });
    renderAt("/school?tab=plans");
    await userEvent.click(await screen.findByRole("button", { name: /Sciences/ }));
    await userEvent.click(screen.getByRole("button", { name: /(ManageBac units|unit ManageBac)/ }));
    await screen.findByText("Cells");
    await userEvent.click(screen.getByRole("button", { name: /(Start the plan from 1 units|Bắt đầu kế hoạch từ 1 unit)/ }));
    expect(write).toHaveBeenCalledWith(session, "/plans/from-managebac", {
      yearId: "y1",
      subjectId: "s1",
      gradeId: "g1",
      unitIds: ["u1"],
    });
  });

  it("QA-0b: a break shows the last school day and the next school week, and says so", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue({
      ...overview,
      scope: { all: true, manager: false, programmes: [], qa: true },
    } as typeof overview);
    const zero = { prepared: 0, partial: 0, not_started: 0, no_unit: 0, not_ready: 0, excluded: 0 };
    const v = {
      thresholds: QA_THRESHOLDS,
      programmes: [],
      programme: null,
      attendance: {
        date: "2026-12-18",
        shiftedFrom: "2026-12-27",
        noSchool: false,
        periods: { total: 0, marked: 0, partial: 0, missing: 0, upcoming: 0 },
        homerooms: { total: 0, marked: 0, partial: 0, missing: 0, upcoming: 0 },
        periodsLevel: null,
        homeroomsLevel: null,
        items: [],
        recurring: [],
        window: [],
      },
      units: { week: "2027-01-04", shiftedFrom: "2026-12-21", counts: zero, ratio: null, level: null, items: [] },
      gradebook: { available: false },
      generatedAt: "2026-12-27T07:00:00Z",
    } as unknown as QaCompliance;
    const get = vi.spyOn(platformApi, "qaCompliance").mockResolvedValue(v);
    renderAt("/school?tab=qa");
    expect(
      await screen.findByText(
        /(No lessons in the week of 2026-12-21|Tuần 2026-12-21 không có tiết học)/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/(No lessons on 2026-12-27|Không có tiết học ngày 2026-12-27)/)).toBeTruthy();
    // nothing asked: OGC chooses the day and the week
    expect(get).toHaveBeenCalledWith(session, { programme: "", date: "", week: "" });
  });

  it("QA-1a: the term's measures per class, the ones to follow up first; a new thresholds version", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue({
      ...overview,
      scope: { all: true, manager: false, programmes: [], qa: true },
    } as typeof overview);
    vi.spyOn(platformApi, "qaCompliance").mockResolvedValue({
      thresholds: QA_THRESHOLDS,
      programmes: [],
      programme: null,
      attendance: {
        date: "2026-12-23",
        noSchool: false,
        periods: { total: 0, marked: 0, partial: 0, missing: 0, upcoming: 0 },
        homerooms: { total: 0, marked: 0, partial: 0, missing: 0 },
        periodsLevel: null,
        homeroomsLevel: null,
        items: [],
        recurring: [],
        window: [],
      },
      units: {
        week: "2026-12-21",
        counts: { prepared: 0, partial: 0, not_started: 0, no_unit: 0, not_ready: 0, excluded: 0 },
        ratio: null,
        level: null,
        items: [],
      },
      gradebook: { available: false },
      generatedAt: "2026-12-23T07:00:00Z",
    } as unknown as QaCompliance);
    const th = {
      ...QA_PERIOD_THRESHOLDS,
      version: "2026-12-v1",
      planWeeks: { green: 0.9, amber: 0.75 },
      summativeMin: 1,
      formativeRatio: { green: 2, amber: 1 },
      weeklyLoad: { green: 3, amber: 4 },
      unitReview: { green: 0.8, amber: 0.6 },
      gradedOnTime: { green: 0.9, amber: 0.75 },
      gradingDays: 14,
      gradebookComplete: { green: 1, amber: 0.95 },
      reflection: { green: 0.8, amber: 0.6 },
      parallel: { green: 1, amber: 2 },
    };
    vi.spyOn(platformApi, "qaPeriod").mockResolvedValue({
      programmes: [{ id: "g1", name: "IB MYP", preset: "ib_myp" }],
      programme: "g1",
      terms: [{ id: "t1", label: "Quarter 1", from: "2026-08-10", to: "2026-10-16", semester: false }],
      term: "t1",
      semester: false,
      year: null,
      thresholds: th,
      versions: [],
      canSetThresholds: true,
      metrics: [
        {
          key: "planWeeks",
          scope: "quarter",
          counts: { green: 1, amber: 0, red: 1, none: 0 },
          items: [
            { id: "c1", name: "MYP 1 Arts A", subject: "Arts", teachers: ["Ben"], value: 0.5, detail: "5/10", level: "red" },
            { id: "c2", name: "MYP 1 Arts B", subject: "Arts", teachers: [], value: 1, detail: "10/10", level: "green" },
          ],
        },
      ],
      generatedAt: "2026-12-23T07:00:00Z",
    });
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true });
    renderAt("/school?tab=qa");
    await userEvent.click(await screen.findByRole("tab", { name: /^(By term|Theo kỳ)$/ }));
    expect(await screen.findByText("MYP 1 Arts A")).toBeTruthy();
    expect(screen.getByText("50%")).toBeTruthy();
    // what is on track shows on asking
    expect(screen.queryByText("MYP 1 Arts B")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /(Show all|Xem tất cả)/ }));
    expect(screen.getByText("MYP 1 Arts B")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /(Set new thresholds|Đặt ngưỡng mới)/ }));
    await userEvent.type(screen.getByPlaceholderText("2027-01-v1"), "2027-v2");
    await userEvent.click(screen.getByRole("button", { name: /(Save the version|Lưu phiên bản)/ }));
    expect(write).toHaveBeenCalledWith(
      session,
      "/qa/thresholds",
      expect.objectContaining({ version: "2027-v2", planWeeks: { green: 0.9, amber: 0.75 }, gradingDays: 14 }),
    );
    // QA-1b: the term saved as a QA report with QA's comment; the reports listed and opened
    await userEvent.type(screen.getByRole("textbox", { name: /(QA's comment|Nhận xét của QA)/ }), "Plans thin");
    await userEvent.click(screen.getByRole("button", { name: /(Save as a QA report|Lưu thành báo cáo QA)/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/qa/reports", {
      programme: "g1",
      term: "t1",
      note: "Plans thin",
    });
    const summary = {
      id: "r1",
      programme: "g1",
      programmeName: "IB MYP",
      scope: "term" as const,
      label: "Quarter 1 · 2026-08-10",
      version: "2026-12-v1",
      createdAt: "2026-12-23T07:00:00Z",
      createdBy: "Tara",
      note: "Plans thin",
      counts: { green: 1, amber: 0, red: 1, none: 0 },
    };
    vi.spyOn(platformApi, "qaReports").mockResolvedValue({ reports: [summary], canWrite: true });
    vi.spyOn(platformApi, "qaReport").mockResolvedValue({
      ...summary,
      thresholds: th,
      metrics: [
        {
          key: "planWeeks",
          scope: "quarter",
          counts: { green: 1, amber: 0, red: 1, none: 0 },
          items: [],
        },
      ],
      previous: {
        id: "r0",
        label: "Quarter 1 · 2026-08-10",
        createdAt: "2026-11-01T07:00:00Z",
        counts: { planWeeks: { green: 0, amber: 0, red: 2, none: 0 } },
      },
    });
    await userEvent.click(screen.getByRole("tab", { name: /^(QA reports|Báo cáo QA)$/ }));
    await userEvent.click(await screen.findByRole("button", { name: /IB MYP · Quarter 1/ }));
    expect(await screen.findByText(/(before: 2 follow up|trước: 2 cần đôn đốc)/)).toBeTruthy();
    expect(screen.getByText("Plans thin")).toBeTruthy();
  });

  it("K12-MB-2b: the timetables are imported chunk by chunk, with what needs fixing", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    vi.spyOn(platformApi, "schoolManagebac").mockResolvedValue({
      connected: true,
      host: "api.managebac.com",
      school: "SNA",
      grants: 70,
      setAt: "2026-12-24T07:00:00Z",
      lastImport: null,
      lastPeople: null,
      centers: [],
      canConnect: false,
      canImport: true,
      secretsReady: true,
    });
    const chunk = (over: Partial<TimetableImportResult>): TimetableImportResult => ({
      done: 40,
      total: 60,
      next: 40,
      slots: 200,
      noSlots: 1,
      missingPeriods: [],
      placeholders: [],
      skippedYears: [],
      timetables: [{ year: "y1", programme: "IB MYP", id: "tt1" }],
      ...over,
    });
    const write = vi
      .spyOn(platformApi, "schoolWrite")
      .mockResolvedValueOnce({ ok: true, timetable: chunk({ placeholders: ["IB MYP"] }) })
      .mockResolvedValueOnce({
        ok: true,
        timetable: chunk({
          done: 20,
          next: null,
          slots: 90,
          noSlots: 2,
          missingPeriods: [{ programme: "IB DP", periods: [12] }],
        }),
      });
    renderAt("/school?tab=managebac");
    await userEvent.click(
      await screen.findByRole("button", { name: /^(Import the timetables|Nhập thời khoá biểu)$/ }),
    );
    expect(await screen.findByText(/60 \/ 60/)).toBeTruthy();
    expect(write.mock.calls.map((c) => c[2])).toEqual([{ offset: 0 }, { offset: 40 }]);
    expect(screen.getByText(/290/)).toBeTruthy();
    expect(screen.getByText(/IB MYP\. (Correct them|Hãy sửa)/)).toBeTruthy();
    expect(screen.getByText(/IB DP: .*12/)).toBeTruthy();
  });

  it("RC-1: report periods set by the academic manager; the checks per learner; the homeroom comment", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    const period: ReportPeriod = {
      id: "rp1",
      yearId: "y1",
      termId: "t1",
      termLabel: "Semester 1",
      label: "Semester 1 – Quarter 1",
      kind: "interim",
      seq: 1,
      closesOn: "2026-11-20",
      releasesOn: null,
      sections: { homeroom: true, finalGrade: false, attendance: true },
        letter: null,
    };
    vi.spyOn(platformApi, "reportPeriods").mockResolvedValue({
      yearId: "y1",
      terms: [{ id: "t1", label: "Semester 1", from: "2026-09-05", to: "2027-01-15" }],
      periods: [period],
      canManage: true,
    });
    const learners: ReportLearners = {
      period,
      canApprove: true,
      homerooms: [{ id: "h1", name: "6A" }],
      rows: [
        { learnerId: "l1", name: "Linh", homeroom: "6A", subjects: 2, issues: [], canComment: true, state: { approved: true, changedSinceApproval: false, version: null, releasedAt: null, changedSinceRelease: false } },
        {
          learnerId: "l3",
          name: "Quân",
          homeroom: "6A",
          subjects: 2,
          issues: [],
          canComment: true,
          state: { approved: false, changedSinceApproval: false, version: null, releasedAt: null, changedSinceRelease: false },
        },
        {
          learnerId: "l2",
          name: "Minh",
          homeroom: "6A",
          subjects: 2,
          issues: [
            { code: "grade_not_final", subject: "Toán" },
            { code: "homeroom_comment_missing" },
          ],
          canComment: true,
          state: { approved: false, changedSinceApproval: false, version: null, releasedAt: null, changedSinceRelease: false },
        },
      ],
    };
    vi.spyOn(platformApi, "reportLearners").mockResolvedValue(learners);
    vi.spyOn(platformApi, "reportCard").mockResolvedValue({
      period,
      school: "",
      programme: "THCS",
      year: "2026-2027",
      learner: { id: "l2", name: "Minh", grade: "Lớp 6" },
      homeroom: null,
      subjects: [],
      boundaries: null,
      issues: [],
    } satisfies ReportCard);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true });
    renderAt("/school?tab=reports");
    expect(await screen.findByText(/(2 of 3 cards ready|2\/3 phiếu sẵn sàng)/)).toBeTruthy();
    // RC-2: the ready cards are approved, the approved ones released
    await userEvent.click(screen.getByRole("button", { name: /(Approve 1 ready cards|Duyệt 1 phiếu)/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/report-periods/rp1/approve", { learnerIds: ["l3"] });
    await userEvent.click(screen.getByRole("button", { name: /(Release 1 to families|Phát hành 1 phiếu)/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/report-periods/rp1/release", { learnerIds: ["l1"] });
    expect(screen.getByText(/(Toán: term grade not finalised|Toán: điểm học kỳ chưa chốt)/)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: /(Only cards with something to fix|Chỉ phiếu còn cần sửa)/ }));
    expect(screen.queryByText("Linh")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^(Homeroom comment|Nhận xét chủ nhiệm)$/ }));
    await userEvent.type(await screen.findByRole("textbox", { name: /Minh/ }), "Chăm chỉ");
    await userEvent.click(screen.getByRole("button", { name: /^(Save|Lưu)$/ }));
    expect(write).toHaveBeenCalledWith(session, "/report-periods/rp1/homeroom-comment", {
      learnerId: "l2",
      comment: "Chăm chỉ",
    });
    await userEvent.click(screen.getByRole("button", { name: /(\+ Report period|\+ Kỳ báo cáo)/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /(Name on the card|Tên trên phiếu)/ }), "Giữa kỳ 2");
    await userEvent.click(screen.getByRole("button", { name: /(Save the period|Lưu kỳ báo cáo)/ }));
    expect(write).toHaveBeenLastCalledWith(
      session,
      "/report-periods",
      expect.objectContaining({ yearId: "y1", termId: "t1", label: "Giữa kỳ 2", seq: 2, closesOn: null }),
    );
  });

});
