// K12-1 (owner 23/12, OGC-ADR-084): the school model of the K-12 package — only for a school with
// the package; programmes with grades (GDPT subjects preloaded), years with terms, enrolment in
// two programmes, homerooms and advisors, subject classes, year-end promotion run once.
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  QaCompliance,
  QaPeriodReport,
  QaReportDetail,
  QaReportsView,
  ClassAttendanceGrid,
  MbUnitsState,
  TasksRead,
  UnitsRead,
  ClassInfo,
  ClassUnitsView,
  StudentCard,
  ContentCourse,
  ContentView,
  CoverageView,
  CrosswalkView,
  PromotionPlan,
  SchoolOverview,
  SchoolYearDetail,
  StandardsView,
  TimetableView,
  HomeroomDay,
  HomeroomMonth,
  MyAttendance,
  ManagebacView,
  StructurePlan,
  PeoplePlan,
  TimetableImportResult,
  StudentsPlan,
  SchoolPositions,
  CriteriaView,
  PlansView,
  CourseUnitsView,
  ClassTasksView,
  ClassGradebook,
  AttendanceRead,
  ClassAttendanceRead,
  GradesRead,
  MyResults,
  ClassTermGrades,
  TermGradesStatus,
  ReportPeriodsView,
  ReportLearners,
  ReportCard,
  MyReportCards,
  ClassAtl,
  ContactBookView,
  ConductOverview,
  AwardsOverview,
  Invoice,
  MyBilling,
  SchoolFeeGenerate,
  GdptClassMarks,
  AttendanceIntel,
  StudentProfile,
  ClassPeriodAttendance,
  ClassesPeriodAttendance,
  BehaviourRead,
  PortfolioCreated,
  PortfolioClassRoster,
  PortfolioFeed,
  PortfolioEvidence,
  PortfolioTargets,
  ClassPortfolioEvidence,
  PortfolioSettings,
  PortfolioView,
  SchoolClassList,
  K12WorkforceView,
  K12PlanView,
  K12ScenarioInput,
  K12ScenarioSummary,
  K12HiringView,
  K12PositionView,
  IbAssignResult,
  IbManagerView,
  CoreRoster,
  ProjectKind,
  ProjectRoster,
  ProjectWorksheet,
  CoreWorksheet,
  StudentAssignments,
  StudentBehaviour,
  StudentAttendance,
  HocBaView,
  MyHocBa,
  ReleasedHocBa,
  SchoolFeeImportResult,
  SchoolFeesView,
  AwardSuggestion,
  LearnerAwardsView,
  ConductRatingsView,
  LearnerConductView,
  ContactDailyView,
  ContactInbox,
  AuthoredCourseSummary,
  UnitTemplateView,
} from "@ogc/contracts";
import { buildIiosMock, type IiosMockState } from "@ogc/iios-mock";
import { memoryDirectoryQueue } from "@ogc/iios-mock/directory";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { runMbSync } from "./domains/mbSync.js";
import type { DriveClient } from "./gdrive.js";
import { PORTFOLIO_CHUNK, PROJECT_GRADES, PROJECT_STEPS, SCALE_RANGE } from "@ogc/contracts";
import { A2E, A2M, B1E, BEN, L, LUMEN, NOVA, seedDev, TARA } from "./seed.js";
import { schoolDays } from "./domains/schoolTimetable.js";
import { ADMIN_URL, freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "school-test-secret-0123456789abcd";
// one test walks a whole school year (CP-3 … PF-2): longer than vitest's 5 s on a busy runner
vi.setConfig({ testTimeout: 30_000 });
const NOW = Date.parse("2026-12-23T05:00:00Z");
const PLATFORM = "00000000-0000-4000-8000-0000000000ff";
const SAM = "iios-principal-staff-1";
const TARA_P = "iios-principal-teacher-1";
const LINH_P = "iios-principal-learner-1";
const LUMEN_STAFF = "iios-principal-staff-org2";
let seq = 0;
const key = () => `school-${Date.now()}-${++seq}-abc`;

/** SP-5a: an in-memory Shared Drive (sessions, chunks, files, trash) */
const driveFiles = new Map<string, { bytes: Buffer; mime: string; trashed: boolean }>();
const driveSessions = new Map<string, { mime: string; got: Buffer[] }>();
const fakeDrive: DriveClient = {
  async ensureFolder(parts) {
    return `folder_${parts.join("_").replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 90);
  },
  async startUpload(_folder, _name, mime) {
    const id = `https://www.googleapis.com/upload/session/${randomUUID()}`;
    driveSessions.set(id, { mime, got: [] });
    return id;
  },
  async putChunk(session, bytes, start, total) {
    const s = driveSessions.get(session)!;
    const have = s.got.reduce((n, b) => n + b.length, 0);
    if (start !== have) throw new Error("gap");
    s.got.push(Buffer.from(bytes));
    const now = have + bytes.length;
    if (now < total) return { received: now, fileId: null };
    const fileId = `drv${randomUUID().replace(/-/g, "")}`;
    driveFiles.set(fileId, { bytes: Buffer.concat(s.got), mime: s.mime, trashed: false });
    return { received: total, fileId };
  },
  async stat(id) {
    const f = driveFiles.get(id);
    return f
      ? { id, size: f.bytes.length, mimeType: f.mime, driveId: "drive", trashed: f.trashed }
      : null;
  },
  async download(id) {
    const f = driveFiles.get(id)!;
    return new Response(f.bytes, {
      status: 200,
      headers: { "content-length": String(f.bytes.length) },
    });
  },
  async thumbnail() {
    return null;
  },
  async trash(id) {
    const f = driveFiles.get(id);
    if (f) f.trashed = true;
  },
};

describe.skipIf(!hasPg)("K-12 school model — API (ADR-084)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let state: IiosMockState;
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  let su: pg.Client;

  beforeAll(async () => {
    ({ app: iios, state } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    state.attachments.clear();
    const u = new URL(ADMIN_URL);
    u.pathname = `/${t.name}`;
    su = new pg.Client({ connectionString: u.toString() });
    await su.connect();
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
      platform: { orgId: PLATFORM, orgName: "OGC Platform" },
    });
    await api.ready();
  });
  afterAll(async () => {
    await su?.end();
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const as = async (principalId: string, orgId = NOVA) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId }),
    });
    const g = ((await r.json()) as { grant: string }).grant;
    return (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": orgId,
          ...(method !== "GET" ? { "idempotency-key": key() } : {}),
          ...(Buffer.isBuffer(body) ? { "content-type": "application/octet-stream" } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  type Call = Awaited<ReturnType<typeof as>>;
  const json = <T>(r: { json: () => unknown }) => r.json() as T;
  const overview = async (c: Call) => json<SchoolOverview>(await c("GET", "/v1/school"));
  const detail = async (c: Call, id: string) =>
    json<SchoolYearDetail>(await c("GET", `/v1/school/years/${id}`));

  it("is only there for a school with the K-12 package", async () => {
    const sam = await as(SAM);
    expect((await sam("GET", "/v1/school")).statusCode).toBe(404);
    expect(
      json<{ reason: string }>(await sam("POST", "/v1/school/programmes", { preset: "ib_myp" }))
        .reason,
    ).toBe("no_k12_package");
    await su.query(
      `INSERT INTO org_package (org_id, customer_org, packages, updated_by, updated_at) VALUES ('${PLATFORM}', '${NOVA}', '{language_school,k12}', 'test', now())`,
    );
    // the package cache holds a minute: a fresh API instance sees it at once
    await api.close();
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
      platform: { orgId: PLATFORM, orgName: "OGC Platform" },
      drive: fakeDrive,
    });
    await api.ready();
    const o = await overview(await as(SAM));
    expect(o).toMatchObject({
      programmes: [],
      years: [],
      subjects: [],
      learnerCap: 400,
      learners: 7,
      canManage: true,
    });
    // Lumen has no K-12 package; learners and parents never read the school model
    expect((await (await as(LUMEN_STAFF, LUMEN))("GET", "/v1/school")).statusCode).toBe(404);
    expect((await (await as(LINH_P))("GET", "/v1/school")).statusCode).toBe(403);
    // a teacher reads the structure, but changes nothing and sees no student list
    const tara = await as(TARA_P);
    expect((await overview(tara)).canManage).toBe(false);
    expect(
      json<{ reason: string }>(await tara("POST", "/v1/school/programmes", { preset: "ib_myp" }))
        .reason,
    ).toBe("not_staff");
  });

  let lower = ""; // GDPT THCS
  let myp = "";
  let y26 = "";
  let y27 = "";
  let myp26 = "";
  const grade = (o: SchoolOverview, programme: string, n: number) =>
    o.programmes.find((p) => p.id === programme)!.grades.find((g) => g.number === n)!.id;

  it("programmes come with their grades; GDPT ones with the official subjects", async () => {
    const sam = await as(SAM);
    const r = json<{ ok: boolean; id: string; subjects: number }>(
      await sam("POST", "/v1/school/programmes", { preset: "gdpt_lower" }),
    );
    expect(r).toMatchObject({ ok: true, subjects: 13 });
    lower = r.id;
    myp = json<{ id: string }>(await sam("POST", "/v1/school/programmes", { preset: "ib_myp" })).id;
    expect(
      json<{ reason: string }>(await sam("POST", "/v1/school/programmes", { preset: "ib_myp" }))
        .reason,
    ).toBe("name_taken");
    expect(
      json<{ reason: string }>(await sam("POST", "/v1/school/programmes", { preset: "nope" }))
        .reason,
    ).toBe("invalid");
    const o = await overview(sam);
    expect(o.programmes.map((p) => [p.name, p.grades.map((g) => g.label)])).toEqual([
      ["THCS (GDPT 2018)", ["Lớp 6", "Lớp 7", "Lớp 8", "Lớp 9"]],
      [
        "IB MYP",
        [
          "MYP 1 (Grade 6)",
          "MYP 2 (Grade 7)",
          "MYP 3 (Grade 8)",
          "MYP 4 (Grade 9)",
          "MYP 5 (Grade 10)",
        ],
      ],
    ]);
    expect(o.subjects.filter((s) => s.programmeId === lower).map((s) => s.name)).toContain(
      "Khoa học tự nhiên",
    );
    // the school renames, hides and adds subjects
    const khtn = o.subjects.find((s) => s.name === "Khoa học tự nhiên")!;
    expect((await sam("POST", `/v1/school/subjects/${khtn.id}`, { active: false })).json()).toEqual(
      { ok: true },
    );
    expect(
      json<{ ok: boolean }>(
        await sam("POST", "/v1/school/subjects", {
          programmeId: myp,
          name: "Vietnamese Language and Literature",
          group: "MYP",
          grades: [6, 7],
        }),
      ).ok,
    ).toBe(true);
    expect((await overview(sam)).subjects.find((s) => s.id === khtn.id)!.active).toBe(false);
  });

  it("school years with terms; the first of a programme is current", async () => {
    const sam = await as(SAM);
    const terms = [
      { label: "Học kỳ 1", startsOn: "2026-09-05", endsOn: "2027-01-15" },
      { label: "Học kỳ 2", startsOn: "2027-01-18", endsOn: "2027-05-31" },
    ];
    y26 = json<{ id: string }>(
      await sam("POST", "/v1/school/years", {
        programmeId: lower,
        label: "2026-2027",
        startsOn: "2026-09-05",
        endsOn: "2027-05-31",
        terms,
      }),
    ).id;
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/years", {
          programmeId: lower,
          label: "2026-2027",
          startsOn: "2026-09-05",
          endsOn: "2027-05-31",
        }),
      ).reason,
    ).toBe("label_taken");
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/years", {
          programmeId: lower,
          label: "2027-2028",
          startsOn: "2027-09-05",
          endsOn: "2028-05-31",
          terms: [{ label: "HK1", startsOn: "2027-08-01", endsOn: "2027-12-01" }],
        }),
      ).reason,
    ).toBe("dates");
    y27 = json<{ id: string }>(
      await sam("POST", "/v1/school/years", {
        programmeId: lower,
        label: "2027-2028",
        startsOn: "2027-09-05",
        endsOn: "2028-05-31",
      }),
    ).id;
    myp26 = json<{ id: string }>(
      await sam("POST", "/v1/school/years", {
        programmeId: myp,
        label: "2026-2027",
        startsOn: "2026-08-20",
        endsOn: "2027-06-10",
      }),
    ).id;
    const ys = (await overview(sam)).years;
    expect(ys.find((y) => y.id === y26)).toMatchObject({
      current: true,
      terms: [{ label: "Học kỳ 1" }, { label: "Học kỳ 2" }],
    });
    expect(ys.find((y) => y.id === y27)!.current).toBe(false);
    expect(ys.find((y) => y.id === myp26)!.current).toBe(true);
  });

  it("enrolment (two programmes at once), homerooms, advisors, subject classes", async () => {
    const sam = await as(SAM);
    const o = await overview(sam);
    const g6 = grade(o, lower, 6);
    const g9 = grade(o, lower, 9);
    expect(
      json<{ added: number }>(
        await sam("POST", `/v1/school/years/${y26}/enrol`, {
          learnerIds: [L(1), L(2)],
          gradeId: g6,
        }),
      ).added,
    ).toBe(2);
    expect(
      json<{ added: number }>(
        await sam("POST", `/v1/school/years/${y26}/enrol`, {
          learnerIds: [L(1), L(3)],
          gradeId: g9,
        }),
      ).added,
    ).toBe(1);
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/years/${y26}/enrol`, {
          learnerIds: [L(4)],
          gradeId: grade(o, myp, 6),
        }),
      ).reason,
    ).toBe("grade_mismatch");
    // Linh also follows IB MYP this year
    await sam("POST", `/v1/school/years/${myp26}/enrol`, {
      learnerIds: [L(1)],
      gradeId: grade(o, myp, 6),
    });

    const h = json<{ id: string }>(
      await sam("POST", `/v1/school/years/${y26}/homerooms`, {
        gradeId: g6,
        name: "6A1",
        teacherId: TARA,
      }),
    ).id;
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/years/${y26}/homerooms`, { gradeId: g6, name: "6A1" }),
      ).reason,
    ).toBe("name_taken");
    expect((await sam("POST", `/v1/school/homerooms/${h}`, { add: [L(1), L(2)] })).json()).toEqual({
      ok: true,
    });
    expect(
      json<{ reason: string }>(await sam("POST", `/v1/school/homerooms/${h}`, { add: [L(3)] }))
        .reason,
    ).toBe("grade_mismatch");
    expect(
      json<{ reason: string }>(await sam("POST", `/v1/school/homerooms/${h}`, { add: [L(5)] }))
        .reason,
    ).toBe("not_enrolled");
    expect(
      (
        await sam("POST", `/v1/school/years/${y26}/students/${L(1)}`, {
          advisors: { cas: BEN, homeroom: TARA },
        })
      ).json(),
    ).toEqual({ ok: true });

    const toan = (await overview(sam)).subjects.find(
      (s) => s.programmeId === lower && s.name === "Toán",
    )!;
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/classes/${A2M}`, { yearId: myp26, subjectId: toan.id }),
      ).reason,
    ).toBe("other_programme");
    expect(
      (
        await sam("POST", `/v1/school/classes/${A2M}`, {
          yearId: y26,
          subjectId: toan.id,
          gradeId: g6,
          teachers: [{ teacherId: BEN, role: "co_teacher" }],
        })
      ).json(),
    ).toEqual({ ok: true });

    const d = await detail(sam, y26);
    expect(d.students.map((s) => [s.learnerId, s.homeroomId === h, s.alsoIn])).toEqual(
      expect.arrayContaining([
        [L(1), true, ["IB MYP"]],
        [L(2), true, []],
        [L(3), false, []],
      ]),
    );
    expect(d.students.find((s) => s.learnerId === L(1))!.advisors).toEqual(
      expect.arrayContaining([
        { role: "cas", teacherId: BEN },
        { role: "homeroom", teacherId: TARA },
      ]),
    );
    expect(d.homerooms).toEqual([{ id: h, gradeId: g6, name: "6A1", teacherId: TARA, members: 2 }]);
    expect(d.classes).toEqual([
      {
        classId: A2M,
        name: "A2 Morning — Mon/Wed",
        subjectId: toan.id,
        gradeId: g6,
        teacherId: TARA,
        learners: 3,
        teachers: [{ teacherId: BEN, role: "co_teacher" }],
      },
    ]);
    expect(d.unlinkedClasses.map((k) => k.classId)).not.toContain(A2M);
    expect(d.available.map((a) => a.learnerId)).not.toContain(L(1));
    // the student list is staff only
    expect((await (await as(TARA_P))("GET", `/v1/school/years/${y26}`)).statusCode).toBe(403);
  });

  it("year-end promotion: a preview, then one run; the last grade graduates", async () => {
    const sam = await as(SAM);
    const prev = json<{ ok: boolean; plan: PromotionPlan }>(
      await sam("POST", `/v1/school/years/${y26}/promote`, {
        toYearId: y27,
        keep: [L(2)],
        apply: false,
      }),
    );
    expect(prev.plan).toMatchObject({
      fromYear: "2026-2027",
      toYear: "2027-2028",
      moved: 1,
      kept: 1,
      graduated: 1,
    });
    expect(prev.plan.lines.find((l) => l.learnerId === L(1))).toMatchObject({
      from: "Lớp 6",
      to: "Lớp 7",
      action: "moves",
    });
    expect(prev.plan.lines.find((l) => l.learnerId === L(3))).toMatchObject({
      from: "Lớp 9",
      to: null,
      action: "graduates",
    });
    expect((await detail(sam, y27)).students).toEqual([]); // the preview changes nothing
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/years/${y26}/promote`, { toYearId: myp26, apply: true }),
      ).reason,
    ).toBe("other_programme");
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/years/${y27}/promote`, { toYearId: y26, apply: true }),
      ).reason,
    ).toBe("year_order");

    expect(
      json<{ ok: boolean }>(
        await sam("POST", `/v1/school/years/${y26}/promote`, {
          toYearId: y27,
          keep: [L(2)],
          apply: true,
        }),
      ).ok,
    ).toBe(true);
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/years/${y26}/promote`, { toYearId: y27, apply: true }),
      ).reason,
    ).toBe("already_promoted");
    const o = await overview(sam);
    const d = await detail(sam, y27);
    expect(d.year).toMatchObject({ current: true, students: 2 });
    expect(o.years.find((y) => y.id === y26)).toMatchObject({ current: false, promotedTo: y27 });
    expect(Object.fromEntries(d.students.map((s) => [s.learnerId, s.gradeId]))).toEqual({
      [L(1)]: grade(o, lower, 7),
      [L(2)]: grade(o, lower, 6),
    });
    expect(d.students.every((s) => s.homeroomId === null)).toBe(true); // new homerooms each year
    expect(d.available.map((a) => a.learnerId)).not.toContain(L(3)); // graduated
    expect((await detail(sam, y26)).students.find((s) => s.learnerId === L(3))!.status).toBe(
      "graduated",
    );
    const audit = await su.query(
      "select count(*)::int n from audit_event where action = 'school:manage' and outcome = 'allowed'",
    );
    expect(audit.rows[0].n).toBeGreaterThan(10);
  });

  it("an access policy without school:manage (and no academic position) keeps staff out of the school", async () => {
    // AR-0 (owner 27/12): a narrowed staff member reaches the school's academic routes with
    // school:manage or an academic position only (before, a front desk could read the structure)
    state.attachments.set(SAM, "policy-front-desk-d1");
    try {
      const sam = await as(SAM);
      expect((await sam("GET", "/v1/school")).statusCode).toBe(403);
      expect(
        json<{ reason: string }>(
          await sam("POST", "/v1/school/programmes", { preset: "cambridge" }),
        ).reason,
      ).toBe("access_policy");
    } finally {
      state.attachments.clear();
    }
  });

  it("K12-R-1: the academic manager and the coordinators; a coordinator changes their programme only", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    const appoint = (c: Call, body: object) => c("POST", "/v1/school/positions", body);
    // only the school's administrator appoints the academic manager
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/positions", { principal: TARA_P, kind: "academic_manager" }),
      ).reason,
    ).toBe("not_allowed");
    expect(
      json<{ reason: string }>(
        await appoint(admin, { principal: "nobody", kind: "coordinator", programme: myp }),
      ).reason,
    ).toBe("not_a_member");
    expect(
      json<{ reason: string }>(await appoint(admin, { principal: TARA_P, kind: "coordinator" }))
        .reason,
    ).toBe("invalid");
    expect(
      (await appoint(admin, { principal: TARA_P, kind: "coordinator", programme: myp })).statusCode,
    ).toBe(200);
    expect(
      json<{ reason: string }>(
        await appoint(admin, { principal: TARA_P, kind: "coordinator", programme: myp }),
      ).reason,
    ).toBe("already_appointed");
    // the MYP coordinator (a teacher) changes MYP, nothing else
    const o = await overview(tara);
    expect(o.canManage).toBe(true);
    expect(o.scope).toEqual({ all: false, manager: false, programmes: [myp], qa: true });
    expect(
      (
        await tara("POST", "/v1/school/subjects", {
          programmeId: myp,
          name: "Coordinator's subject",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      json<{ reason: string }>(
        await tara("POST", "/v1/school/subjects", { programmeId: lower, name: "Not mine" }),
      ).reason,
    ).toBe("not_your_programme");
    expect(
      json<{ reason: string }>(
        await tara("POST", "/v1/school/years", {
          programmeId: myp,
          label: "x",
          startsOn: "2030-08-01",
          endsOn: "2031-06-01",
        }),
      ).reason,
    ).toBe("not_your_programme");
    expect((await tara("GET", `/v1/school/years/${myp26}`)).statusCode).toBe(200);
    expect((await tara("GET", `/v1/school/years/${y26}`)).statusCode).toBe(403);
    // a coordinator appoints nobody
    expect(
      json<{ reason: string }>(
        await appoint(tara, { principal: SAM, kind: "coordinator", moet: true }),
      ).reason,
    ).toBe("not_allowed");
    // the academic manager: every programme, appoints coordinators
    expect((await appoint(admin, { principal: SAM, kind: "academic_manager" })).statusCode).toBe(
      200,
    );
    const list = json<SchoolPositions>(await tara("GET", "/v1/school/positions"));
    expect(list.positions.map((p) => p.kind).sort()).toEqual(["academic_manager", "coordinator"]);
    expect(list.canAppointCoordinators).toBe(false);
    // ending a role takes the rights away
    const mine = list.positions.find((p) => p.principalId === TARA_P)!;
    expect((await tara("POST", `/v1/school/positions/${mine.id}/end`, {})).statusCode).toBe(403);
    expect((await sam("POST", `/v1/school/positions/${mine.id}/end`, {})).statusCode).toBe(200);
    expect((await overview(tara)).canManage).toBe(false);
    const am = list.positions.find((p) => p.kind === "academic_manager")!;
    expect((await admin("POST", `/v1/school/positions/${am.id}/end`, {})).statusCode).toBe(200);
  });

  // ── K12-1b (ADR-085) ──────────────────────────────────────────────────────────────────────
  let integrated = "";
  it("K12-1b: new presets; the integrated programme is enrichment and its subjects extend the core ones", async () => {
    const sam = await as(SAM);
    integrated = json<{ id: string }>(
      await sam("POST", "/v1/school/programmes", { preset: "integrated" }),
    ).id;
    const us = json<{ id: string; subjects: number }>(
      await sam("POST", "/v1/school/programmes", { preset: "us_ca" }),
    );
    expect(us.subjects).toBe(10);
    await sam("POST", "/v1/school/programmes", { preset: "cambridge_igcse" });
    const o = await overview(sam);
    const p = (id: string) => o.programmes.find((x) => x.id === id)!;
    expect(p(integrated).kind).toBe("enrichment");
    expect(p(us.id)).toMatchObject({ kind: "core" });
    expect(
      p(us.id)
        .grades.map((g) => g.label)
        .slice(0, 2),
    ).toEqual(["Kindergarten", "Grade 1"]);
    expect(
      o.programmes.find((x) => x.preset === "cambridge_igcse")!.grades.map((g) => g.label),
    ).toEqual(["IGCSE year 1", "IGCSE year 2"]);
    const toan = o.subjects.find((s) => s.programmeId === lower && s.name === "Toán")!;
    const toanEn = o.subjects.find(
      (s) => s.programmeId === integrated && s.name === "Toán (tiếng Anh)",
    )!;
    expect(toanEn.coreSubjectId).toBe(toan.id);
    // a core programme's subject does not extend another subject
    const math = o.subjects.find(
      (s) => s.programmeId === us.id && s.name.startsWith("Mathematics"),
    )!;
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/subjects/${math.id}`, { coreSubjectId: toan.id }),
      ).reason,
    ).toBe("not_core_subject");
  });

  it("K12-1b: MOET lower-secondary requirements load once into a GDPT subject; the school adds its own standards", async () => {
    const sam = await as(SAM);
    const o = await overview(sam);
    const toan = o.subjects.find((s) => s.programmeId === lower && s.name === "Toán")!;
    const math = o.subjects.find((s) => s.name === "Mathematics (Common Core)")!;
    expect(
      json<{ added: number }>(
        await sam("POST", `/v1/school/subjects/${toan.id}/standards/moet`, {}),
      ).added,
    ).toBe(290);
    expect(
      json<{ added: number }>(
        await sam("POST", `/v1/school/subjects/${toan.id}/standards/moet`, {}),
      ).added,
    ).toBe(0);
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/subjects/${math.id}/standards/moet`, {}),
      ).reason,
    ).toBe("not_moet");
    const v = json<StandardsView>(await sam("GET", `/v1/school/standards?subjectId=${toan.id}`));
    expect(v).toMatchObject({ canManage: true, canLoadMoet: true });
    expect(v.standards[0]).toMatchObject({
      code: "MOET2018-T6-SDS-01",
      grade: 6,
      framework: "moet2018",
      source: "moet2018",
    });
    expect((await overview(sam)).subjects.find((s) => s.id === toan.id)!.standards).toBe(290);
    const toanEn = o.subjects.find(
      (s) => s.programmeId === integrated && s.name === "Toán (tiếng Anh)",
    )!;
    const r = json<{ ok: boolean; id: string }>(
      await sam("POST", `/v1/school/subjects/${toanEn.id}/standards`, {
        code: "INT-M6-01",
        description: "Use set notation in English",
        grade: 6,
      }),
    );
    expect(r.ok).toBe(true);
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/subjects/${toanEn.id}/standards`, {
          code: "INT-M6-01",
          description: "Again",
        }),
      ).reason,
    ).toBe("code_taken");
    // a teacher reads standards but does not edit them
    const tara = await as(TARA_P);
    expect(
      json<StandardsView>(await tara("GET", `/v1/school/standards?subjectId=${toan.id}`)),
    ).toMatchObject({ canManage: false, canPropose: true, canLoadMoet: true });
    expect(
      json<{ reason: string }>(
        await tara("POST", `/v1/school/subjects/${toanEn.id}/standards`, {
          code: "X",
          description: "No",
        }),
      ).reason,
    ).toBe("not_staff");
  });

  it("K12-1b: a link between standards is proposed by one person and decided by another", async () => {
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    const o = await overview(sam);
    const toan = o.subjects.find((s) => s.programmeId === lower && s.name === "Toán")!;
    const toanEn = o.subjects.find(
      (s) => s.programmeId === integrated && s.name === "Toán (tiếng Anh)",
    )!;
    const moet = json<StandardsView>(
      await sam("GET", `/v1/school/standards?subjectId=${toan.id}`),
    ).standards;
    const mine = json<StandardsView>(
      await sam("GET", `/v1/school/standards?subjectId=${toanEn.id}`),
    ).standards[0]!;
    const link = json<{ ok: boolean; id: string }>(
      await tara("POST", "/v1/school/standard-links", {
        fromId: mine.id,
        toId: moet[0]!.id,
        relation: "equivalent",
        note: "same idea, in English",
      }),
    );
    expect(link.ok).toBe(true);
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/standard-links", {
          fromId: moet[0]!.id,
          toId: mine.id,
          relation: "partial",
        }),
      ).reason,
    ).toBe("already_linked");
    expect(
      json<{ reason: string }>(
        await tara("POST", `/v1/school/standard-links/${link.id}/decide`, { approve: true }),
      ).reason,
    ).toBe("not_allowed");
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/standard-links/${link.id}/decide`, { approve: false }),
      ).reason,
    ).toBe("note_required");
    expect(
      (await sam("POST", `/v1/school/standard-links/${link.id}/decide`, { approve: true })).json(),
    ).toEqual({ ok: true });
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/standard-links/${link.id}/decide`, { approve: true }),
      ).reason,
    ).toBe("decided");
    // the staff member who proposes cannot approve their own link
    const own = json<{ id: string }>(
      await sam("POST", "/v1/school/standard-links", {
        fromId: mine.id,
        toId: moet[1]!.id,
        relation: "partial",
      }),
    ).id;
    expect(
      json<{ reason: string }>(
        await sam("POST", `/v1/school/standard-links/${own}/decide`, { approve: true }),
      ).reason,
    ).toBe("own_proposal");
    const v = json<StandardsView>(await sam("GET", `/v1/school/standards?subjectId=${toanEn.id}`));
    // both proposed at the same (test) instant: compare without order
    expect(v.links.map((l) => [l.state, l.proposedBy, l.proposedByMe])).toHaveLength(2);
    expect(v.links.map((l) => [l.state, l.proposedBy, l.proposedByMe])).toEqual(
      expect.arrayContaining([
        ["approved", "Tara", false],
        ["proposed", expect.any(String), true],
      ]),
    );
    expect(v.linked.map((x) => [x.code, x.subjectName, x.programmeName])).toEqual(
      expect.arrayContaining([["MOET2018-T6-SDS-01", "Toán", "THCS (GDPT 2018)"]]),
    );
  });

  it("subjects follow the programme document's order; IB programmes have their groups; missing usual subjects come back", async () => {
    const sam = await as(SAM);
    const prim = json<{ id: string }>(
      await sam("POST", "/v1/school/programmes", { preset: "gdpt_primary" }),
    ).id;
    const o = await overview(sam);
    expect(
      o.subjects
        .filter((x) => x.programmeId === prim)
        .map((x) => x.name)
        .slice(0, 3),
    ).toEqual(["Tiếng Việt", "Toán", "Đạo đức"]);
    expect(o.subjects.filter((x) => x.programmeId === myp).map((x) => x.name)).toContain(
      "Personal Project",
    );
    await su.query(`delete from k12_subject where programme_id = '${myp}' and name = 'Design'`);
    expect(
      json<{ added: number }>(await sam("POST", `/v1/school/programmes/${myp}/subjects/preset`, {}))
        .added,
    ).toBe(1);
    expect(
      json<{ added: number }>(await sam("POST", `/v1/school/programmes/${myp}/subjects/preset`, {}))
        .added,
    ).toBe(0);
  });

  // ── K12-1c (ADR-087) ──────────────────────────────────────────────────────────────────────
  it("K12-1c: lessons and questions of a course are linked to standards; only staff and the course's teacher", async () => {
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    const list = json<{ courses: ContentCourse[] }>(
      await tara("GET", "/v1/school/content"),
    ).courses;
    expect(list.find((c) => c.ref === "CS-A2-EVERYDAY")).toMatchObject({ canEdit: true });
    expect(list.find((c) => c.ref === "CS-A2-PHONICS")).toMatchObject({ canEdit: false }); // Ben's
    const v = json<ContentView>(await tara("GET", "/v1/school/content?course=CS-A2-EVERYDAY"));
    expect(v.from).toBe("published");
    const lesson = v.lessons.find((l) => l.blocks.length > 0)!;
    const block = lesson.blocks[0]!;
    const o = await overview(sam);
    const toan = o.subjects.find((x) => x.programmeId === lower && x.name === "Toán")!;
    const moet = json<StandardsView>(
      await sam("GET", `/v1/school/standards?subjectId=${toan.id}`),
    ).standards;
    expect(
      json<{ ok: boolean }>(
        await tara("POST", "/v1/school/content/link", {
          course: "CS-A2-EVERYDAY",
          lesson: lesson.id,
          standard: moet[0]!.id,
        }),
      ).ok,
    ).toBe(true);
    expect(
      json<{ ok: boolean }>(
        await tara("POST", "/v1/school/content/link", {
          course: "CS-A2-EVERYDAY",
          lesson: lesson.id,
          block: block.id,
          standard: moet[0]!.id,
        }),
      ).ok,
    ).toBe(true);
    expect(
      json<{ ok: boolean }>(
        await sam("POST", "/v1/school/content/link", {
          course: "CS-A2-PHONICS",
          lesson: json<ContentView>(await sam("GET", "/v1/school/content?course=CS-A2-PHONICS"))
            .lessons[0]!.id,
          standard: moet[1]!.id,
        }),
      ).ok,
    ).toBe(true);
    // a teacher does not link another teacher's course; an unknown lesson or block is refused
    const ben = json<ContentView>(await sam("GET", "/v1/school/content?course=CS-A2-PHONICS"));
    expect(
      json<{ reason: string }>(
        await tara("POST", "/v1/school/content/link", {
          course: "CS-A2-PHONICS",
          lesson: ben.lessons[0]!.id,
          standard: moet[0]!.id,
        }),
      ).reason,
    ).toBe("not_allowed");
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/content/link", {
          course: "CS-A2-EVERYDAY",
          lesson: lesson.id,
          block: "nope",
          standard: moet[0]!.id,
        }),
      ).reason,
    ).toBe("not_found");
    const after = json<ContentView>(await tara("GET", "/v1/school/content?course=CS-A2-EVERYDAY"));
    expect(after.links.map((l) => [l.lessonId, l.blockId, l.code])).toEqual(
      expect.arrayContaining([
        [lesson.id, null, moet[0]!.code],
        [lesson.id, block.id, moet[0]!.code],
      ]),
    );
    // learners never see this
    expect((await (await as(LINH_P))("GET", "/v1/school/content")).statusCode).toBe(403);
  });

  it("K12-1c: the coverage matrix counts lessons and questions per standard", async () => {
    const sam = await as(SAM);
    const o = await overview(sam);
    const toan = o.subjects.find((x) => x.programmeId === lower && x.name === "Toán")!;
    const c = json<CoverageView>(await sam("GET", `/v1/school/matrix/coverage?subject=${toan.id}`));
    expect(c).toMatchObject({ total: 290, covered: 2, repeated: 0 });
    expect(c.grades.map((g) => g.number)).toEqual([6, 7, 8, 9]);
    const first = c.rows[0]!;
    expect(first).toMatchObject({ lessons: 1, questions: 1 });
    expect(first.courses).toHaveLength(1);
    expect(c.rows[1]).toMatchObject({ lessons: 1, questions: 0 });
    // unlinking takes it out
    const v = json<ContentView>(await sam("GET", "/v1/school/content?course=CS-A2-PHONICS"));
    await sam("POST", "/v1/school/content/link", {
      course: "CS-A2-PHONICS",
      lesson: v.lessons[0]!.id,
      standard: c.rows[1]!.standard.id,
      remove: true,
    });
    expect(
      json<CoverageView>(await sam("GET", `/v1/school/matrix/coverage?subject=${toan.id}`)).covered,
    ).toBe(1);
  });

  it("K12-1c: the crosswalk matrix shows only approved links, from either side", async () => {
    const sam = await as(SAM);
    const o = await overview(sam);
    const toan = o.subjects.find((x) => x.programmeId === lower && x.name === "Toán")!;
    const toanEn = o.subjects.find(
      (x) => x.programmeId === integrated && x.name === "Toán (tiếng Anh)",
    )!;
    const x = json<CrosswalkView>(
      await sam("GET", `/v1/school/matrix/crosswalk?a=${toanEn.id}&b=${toan.id}`),
    );
    expect(x.a).toMatchObject({ subject: "Toán (tiếng Anh)", total: 1, linked: 1 });
    expect(x.b).toMatchObject({ subject: "Toán", total: 290, linked: 1 });
    expect(x.cells).toEqual([{ a: 6, b: 6, count: 1 }]); // the proposed (not approved) link does not count
    expect(x.rows[0]!.links).toEqual([
      expect.objectContaining({ code: "MOET2018-T6-SDS-01", relation: "equivalent" }),
    ]);
    const back = json<CrosswalkView>(
      await sam("GET", `/v1/school/matrix/crosswalk?a=${toan.id}&b=${toanEn.id}`),
    );
    expect(
      back.rows.find((r) => r.standard.code === "MOET2018-T6-SDS-01")!.links.map((l) => l.code),
    ).toEqual(["INT-M6-01"]);
    expect(
      (await sam("GET", `/v1/school/matrix/crosswalk?a=${toan.id}&b=${toan.id}`)).statusCode,
    ).toBe(404);
  });

  // ── K12-2a (ADR-088) ──────────────────────────────────────────────────────────────────────
  it("K12-2a: a rotation skips holidays without advancing; a week keeps its weekdays", () => {
    const rot = schoolDays(
      {
        cycle: "rotation",
        weekdays: [1, 2, 3, 4, 5],
        cycle_days: 3,
        starts_on: "2027-01-04",
        ends_on: "2027-01-12",
      },
      [{ starts_on: "2027-01-06", ends_on: "2027-01-06" }],
    );
    expect(rot).toEqual([
      ["2027-01-04", 1],
      ["2027-01-05", 2],
      ["2027-01-07", 3],
      ["2027-01-08", 1],
      ["2027-01-11", 2],
      ["2027-01-12", 3],
    ]);
    const week = schoolDays(
      {
        cycle: "weekly",
        weekdays: [1, 3],
        cycle_days: 5,
        starts_on: "2027-01-04",
        ends_on: "2027-01-10",
      },
      [],
    );
    expect(week).toEqual([
      ["2027-01-04", 1],
      ["2027-01-06", 3],
    ]);
  });

  it("K12-2a: bell schedule, holidays, a timetable with clashes, import, then sessions for the year", async () => {
    const sam = await as(SAM);
    const view = async (q = "") =>
      json<TimetableView>(
        await sam("GET", `/v1/school/timetable?programme=${lower}&year=${y26}${q}`),
      );
    // the bell schedule of the programme
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/periods", {
          programme: lower,
          periods: [
            { label: "Tiết 1", startsAt: "07:30", endsAt: "08:15", kind: "lesson" },
            { label: "Tiết 2", startsAt: "08:00", endsAt: "08:45", kind: "lesson" },
          ],
        }),
      ).reason,
    ).toBe("times");
    expect(
      (
        await sam("POST", "/v1/school/periods", {
          programme: lower,
          periods: [
            { label: "Tiết 1", startsAt: "07:30", endsAt: "08:15", kind: "lesson" },
            { label: "Ra chơi", startsAt: "08:15", endsAt: "08:30", kind: "break" },
            { label: "Tiết 2", startsAt: "08:30", endsAt: "09:15", kind: "lesson" },
            { label: "Tiết 6", startsAt: "13:00", endsAt: "13:45", kind: "lesson" },
          ],
        })
      ).json(),
    ).toEqual({ ok: true });
    let v = await view();
    expect(v.periods.map((p) => p.label)).toEqual(["Tiết 1", "Ra chơi", "Tiết 2", "Tiết 6"]);
    const P = (label: string) => v.periods.find((p) => p.label === label)!.id;

    // one holiday for two years at once (ManageBac keeps one school calendar)
    expect(
      json<{ added: number }>(
        await sam("POST", "/v1/school/holidays", {
          years: [y26, myp26],
          label: "Tết Dương lịch",
          from: "2027-01-01",
          to: "2027-01-01",
        }),
      ).added,
    ).toBe(2);

    // a timetable inside the year; a second one may not overlap it
    const tt = json<{ id: string }>(
      await sam("POST", "/v1/school/timetables", {
        year: y26,
        label: "Đợt 1",
        cycle: "weekly",
        weekdays: [1, 2, 3, 4, 5],
        cycleDays: 5,
        from: "2026-12-21",
        to: "2027-01-08",
      }),
    ).id;
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/timetables", {
          year: y26,
          label: "Đợt 2",
          cycle: "weekly",
          weekdays: [1, 2, 3, 4, 5],
          cycleDays: 5,
          from: "2027-01-05",
          to: "2027-02-01",
        }),
      ).reason,
    ).toBe("overlap");

    // a second subject class of the year, taught by Ben (co-teacher of A2M)
    const o = await overview(sam);
    const van = o.subjects.find((x) => x.programmeId === lower && x.name === "Ngữ văn")!;
    await sam("POST", `/v1/school/classes/${A2E}`, { yearId: y26, subjectId: van.id });
    const place = (day: number, period: string, cls: string, extra: object = {}) =>
      sam("POST", "/v1/school/timetable/slot", {
        timetable: tt,
        day,
        period: P(period),
        class: cls,
        ...extra,
      });
    expect((await place(1, "Tiết 1", A2M)).json()).toEqual({ ok: true });
    expect(json<{ reason: string }>(await place(1, "Ra chơi", A2E)).reason).toBe("break");
    expect(json<{ reason: string }>(await place(6, "Tiết 1", A2E)).reason).toBe("day");
    const clash = json<{ reason: string; clashes: { kind: string; what: string }[] }>(
      await place(1, "Tiết 1", A2E),
    );
    expect(clash.reason).toBe("clash");
    expect(clash.clashes).toEqual([expect.objectContaining({ kind: "teacher", what: "Ben" })]);
    expect((await place(1, "Tiết 1", A2E, { force: true })).json()).toEqual({ ok: true });
    v = await view(`&timetable=${tt}`);
    expect(v.clashes).toEqual([
      expect.objectContaining({ day: 1, kind: "teacher", classIds: [A2M, A2E] }),
    ]);
    expect(v.schoolDays).toBe(14);

    // import from Excel: all rows or none
    const bad = json<{ reason: string; errors: { row: number; problem: string }[] }>(
      await sam("POST", "/v1/school/timetable/import", {
        timetable: tt,
        rows: [
          { class: "A2 Morning — Mon/Wed", day: 1, period: "Tiết 1" },
          { class: "Không có", day: 2, period: "Tiết 1" },
        ],
      }),
    );
    expect(bad).toMatchObject({ reason: "rows", errors: [{ row: 2, problem: "class" }] });
    expect(
      (
        await sam("POST", "/v1/school/timetable/import", {
          timetable: tt,
          rows: [
            { class: "a2 morning — mon/wed", day: 1, period: "tiết 1" },
            { class: "A2 Morning — Mon/Wed", day: 3, period: "Tiết 6", room: "P.201" },
            { class: "A2 Evening — Tue/Thu", day: 3, period: "Tiết 1" },
          ],
        })
      ).json(),
    ).toEqual({ ok: true, placed: 3 });
    v = await view(`&timetable=${tt}`);
    expect(v.clashes).toEqual([]);
    expect(v.slots).toHaveLength(3);
    // a period in use stays
    expect(
      json<{ reason: string }>(
        await sam("POST", "/v1/school/periods", {
          programme: lower,
          periods: v.periods
            .filter((p) => p.label !== "Tiết 6")
            .map(({ id, label, startsAt, endsAt, kind }) => ({
              id,
              label,
              startsAt,
              endsAt,
              kind,
            })),
        }),
      ).reason,
    ).toBe("in_use");

    // generate: from now (Wed 23/12 12:00) to 8/1, 1/1 off — past periods of today skipped
    const pre = json<{ created: number; days: number; preview: boolean }>(
      await sam("POST", "/v1/school/timetable/generate", { timetable: tt, preview: true }),
    );
    expect(pre).toMatchObject({
      ok: true,
      days: 12,
      created: 7,
      removed: 0,
      kept: 0,
      preview: true,
    });
    expect(
      json<{ created: number }>(
        await sam("POST", "/v1/school/timetable/generate", { timetable: tt }),
      ).created,
    ).toBe(7);
    const rows = (
      await su.query(
        `select s.id, s.class_id, s.at, s.duration_min, s.room_override, k.on_date::text as on
           from k12_session k join session s on s.id = k.session_id order by s.at`,
      )
    ).rows as {
      id: string;
      class_id: string;
      at: Date;
      duration_min: number;
      room_override: string | null;
      on: string;
    }[];
    expect(rows.map((r) => r.on)).toEqual([
      "2026-12-23",
      "2026-12-28",
      "2026-12-30",
      "2026-12-30",
      "2027-01-04",
      "2027-01-06",
      "2027-01-06",
    ]);
    expect(rows[0]).toMatchObject({ class_id: A2M, duration_min: 45, room_override: "P.201" });
    expect(new Date(rows[0]!.at).toISOString()).toBe("2026-12-23T06:00:00.000Z");
    expect((await view(`&timetable=${tt}`)).timetable).toMatchObject({ sessions: 7 });

    // a used future session stays when regenerating; the others are recreated
    await su.query(
      "insert into attendance (org_id, session_id, learner_id, mark, marked_by) values ($1, $2, $3, 'present', 'test')",
      [NOVA, rows[2]!.id, L(1)],
    );
    expect(
      json<{ created: number; removed: number; kept: number }>(
        await sam("POST", "/v1/school/timetable/generate", { timetable: tt }),
      ),
    ).toMatchObject({ created: 6, removed: 6, kept: 1 });
    expect((await su.query("select count(*)::int as n from k12_session")).rows[0].n).toBe(7);
    // the application (ogc_app) never deletes another session
    await su.query("begin");
    await su.query("set local role ogc_app");
    await su.query("select set_config('app.org_id', $1, true)", [NOVA]);
    await expect(
      su.query(
        `delete from session where id = (select id from session where id not like 'k12%' limit 1)`,
      ),
    ).rejects.toThrow(/only timetable sessions/);
    await su.query("rollback");
    // the family schedule shows the period's room and length
    const linh = await as("iios-principal-learner-1");
    const mine = json<{
      sessions: { sessionId: string; room: string | null; at: string; endAt: string }[];
    }>(await linh("GET", "/v1/me/schedule?week=2026-12-21"));
    const s23 = mine.sessions.find((x) => x.at === "2026-12-23T06:00:00.000Z");
    expect(s23).toMatchObject({
      room: "P.201",
      at: "2026-12-23T06:00:00.000Z",
      endAt: "2026-12-23T06:45:00.000Z",
    });

    // teachers read; a timetable with sessions is not removed; learners never see it
    expect(
      (await (await as(TARA_P))("GET", `/v1/school/timetable?programme=${lower}`)).statusCode,
    ).toBe(200);
    expect(
      json<{ reason: string }>(await sam("POST", "/v1/school/timetables/remove", { id: tt }))
        .reason,
    ).toBe("generated");
    expect((await linh("GET", "/v1/school/timetable")).statusCode).toBe(403);
  });

  // ── K12-2b (ADR-089) ──────────────────────────────────────────────────────────────────────
  it("K12-2b: the form teacher marks the homeroom daily, sees the day's lessons by period; the family sees the marks", async () => {
    const tara = await as(TARA_P);
    const sam = await as(SAM);
    // back to 2026-2027 as the current year (the promotion test moved on to 2027-2028)
    await su.query("update k12_year set is_current = false where programme_id = $1", [lower]);
    await su.query("update k12_year set is_current = true where id = $1", [y26]);
    const day = json<HomeroomDay>(await tara("GET", "/v1/school/homeroom-attendance"));
    expect(day.homerooms.map((h) => [h.name, h.mine])).toEqual([["6A1", true]]);
    expect(day).toMatchObject({ date: "2026-12-23", dayOff: null, canMark: true });
    expect(day.students.map((x) => x.learnerId)).toEqual(expect.arrayContaining([L(1), L(2)]));
    const linhRow = day.students.find((x) => x.learnerId === L(1))!;
    // the timetable lesson of the afternoon (K12-2a), not marked yet
    expect(linhRow.periods).toEqual([
      { periodId: expect.any(String), className: "A2 Morning — Mon/Wed", mark: null },
    ]);
    const h = day.homeroom!.id;
    expect(
      json<{ marked: number }>(
        await tara("POST", "/v1/school/homeroom-attendance", {
          homeroom: h,
          date: "2026-12-23",
          marks: [
            { learner: L(1), mark: "absent", note: "ốm, mẹ gọi điện" },
            { learner: L(2), mark: "present" },
          ],
        }),
      ),
    ).toMatchObject({ ok: true, marked: 2 });
    // marking again replaces
    await tara("POST", "/v1/school/homeroom-attendance", {
      homeroom: h,
      date: "2026-12-22",
      marks: [{ learner: L(1), mark: "late" }],
    });
    const refused = async (c: Call, body: object) =>
      json<{ reason: string }>(
        await c("POST", "/v1/school/homeroom-attendance", { homeroom: h, ...body }),
      ).reason;
    expect(
      await refused(tara, { date: "2026-12-24", marks: [{ learner: L(1), mark: "present" }] }),
    ).toBe("future");
    expect(
      await refused(tara, { date: "2026-12-10", marks: [{ learner: L(1), mark: "present" }] }),
    ).toBe("too_late");
    expect(
      await refused(tara, { date: "2026-12-23", marks: [{ learner: L(3), mark: "present" }] }),
    ).toBe("not_member");
    // staff may mark earlier days
    expect(
      (
        await sam("POST", "/v1/school/homeroom-attendance", {
          homeroom: h,
          date: "2026-12-10",
          marks: [{ learner: L(2), mark: "excused" }],
        })
      ).json(),
    ).toMatchObject({ ok: true });
    const again = json<HomeroomDay>(
      await tara("GET", `/v1/school/homeroom-attendance?homeroom=${h}&date=2026-12-23`),
    );
    expect(again.students.find((x) => x.learnerId === L(1))).toMatchObject({
      mark: "absent",
      note: "ốm, mẹ gọi điện",
    });
    expect(
      json<HomeroomDay>(
        await tara("GET", `/v1/school/homeroom-attendance?homeroom=${h}&date=2026-12-20`),
      ).dayOff,
    ).toBe("weekend");
    const month = json<HomeroomMonth>(
      await sam("GET", `/v1/school/homeroom-attendance/month?homeroom=${h}&month=2026-12`),
    );
    expect(month.days).toEqual(["2026-12-10", "2026-12-22", "2026-12-23"]);
    expect(month.students.find((x) => x.learnerId === L(1))!.counts).toEqual({
      present: 0,
      late: 1,
      absent: 1,
      excused: 0,
    });
    // the family: marks, never the note; learners do not read the homeroom page
    const linh = await as(LINH_P);
    const mine = json<MyAttendance>(await linh("GET", "/v1/me/attendance"));
    expect(mine.learners[0]!.homeroom).toEqual({
      name: "6A1",
      days: [
        { date: "2026-12-23", mark: "absent" },
        { date: "2026-12-22", mark: "late" },
      ],
    });
    expect(JSON.stringify(mine)).not.toContain("ốm");
    expect((await linh("GET", "/v1/school/homeroom-attendance")).statusCode).toBe(403);
  });

  it("K12-CS: a K-12 course sits on a subject and grade; the programme's coordinator reviews it", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const ben = await as("iios-principal-teacher-2");
    const o = await overview(sam);
    const subj = o.subjects.find((x) => x.programmeId === myp)!;
    const g = o.programmes.find((p) => p.id === myp)!.grades[0]!;
    const other = o.programmes.find((p) => p.id === lower)!.grades[0]!;
    // a grade of another programme is refused
    expect(
      json<{ ok: boolean }>(
        await sam("POST", "/v1/courses", {
          title: "Unit on rates",
          school: { subject: subj.id, grade: other.id },
        }),
      ).ok,
    ).toBe(false);
    const made = json<{ ok: boolean; ref: string }>(
      await sam("POST", "/v1/courses", {
        title: "Unit on rates",
        school: { subject: subj.id, grade: g.id },
      }),
    );
    expect(made.ok).toBe(true);
    const list = json<{ courses: AuthoredCourseSummary[] }>(
      await sam("GET", "/v1/courses"),
    ).courses;
    const mine = list.find((c) => c.ref === made.ref)!;
    expect(mine).toMatchObject({
      level: g.label,
      school: { programmeId: myp, subjectId: subj.id, gradeId: g.id },
    });
    // every grade of the subject
    expect(
      json<{ ok: boolean }>(
        await sam("POST", `/v1/courses/${made.ref}/school`, { school: { subject: subj.id } }),
      ).ok,
    ).toBe(true);
    // the MYP coordinator reads and reviews it once it is submitted
    await admin("POST", "/v1/school/positions", {
      principal: "iios-principal-teacher-2",
      kind: "coordinator",
      programme: myp,
    });
    // (in review as submitted by Sam: an empty draft cannot be submitted through the API)
    await su.query(
      `update authored_course set pending_content = draft, pending_by = $2, pending_by_name = 'Sam', pending_at = now()
        where org_id = $1 and ref = $3`,
      [NOVA, SAM, made.ref],
    );
    const seen = json<{ courses: AuthoredCourseSummary[] }>(
      await ben("GET", "/v1/courses"),
    ).courses.find((c) => c.ref === made.ref);
    expect(seen).toMatchObject({ status: "in_review", canReview: true, school: { gradeId: null } });
    const pos = json<SchoolPositions>(await admin("GET", "/v1/school/positions")).positions.find(
      (p) => p.principalId === "iios-principal-teacher-2",
    )!;
    await admin("POST", `/v1/school/positions/${pos.id}/end`, {});
    expect(
      json<{ courses: AuthoredCourseSummary[] }>(await ben("GET", "/v1/courses")).courses.find(
        (c) => c.ref === made.ref,
      ),
    ).toBeUndefined();
  });

  it("K12-R-3: a programme's unit planner template; a course's units; the coordinator comments", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const ben = await as("iios-principal-teacher-2");
    // OGC's starting template; only the programme's coordinator (or the school's administrators) change it
    const v = json<UnitTemplateView>(await ben("GET", `/v1/school/unit-templates/${myp}`));
    expect(v).toMatchObject({ custom: false, canEdit: false });
    expect(v.template.sections[0]!.components.some((c) => c.key === "soi")).toBe(true);
    expect(
      json<{ reason: string }>(
        await ben("POST", `/v1/school/unit-templates/${myp}`, { template: v.template }),
      ).reason,
    ).toBe("not_your_programme");
    const mine = structuredClone(v.template);
    mine.sections[0]!.components.find((c) => c.key === "questions")!.on = false;
    expect(
      (await sam("POST", `/v1/school/unit-templates/${myp}`, { template: mine })).statusCode,
    ).toBe(200);
    expect(
      json<UnitTemplateView>(await ben("GET", `/v1/school/unit-templates/${myp}`)).custom,
    ).toBe(true);
    // a course on MYP: units written along the template
    const o = await overview(sam);
    const subj = o.subjects.find((x) => x.programmeId === myp)!;
    const course = json<{ ref: string }>(
      await sam("POST", "/v1/courses", { title: "Year plan", school: { subject: subj.id } }),
    ).ref;
    const made = json<{ ok: boolean; id: string }>(
      await sam("POST", `/v1/courses/${course}/units`, { title: "Unit 1: Change" }),
    );
    expect(made.ok).toBe(true);
    const save = (body: object) => sam("POST", `/v1/courses/${course}/units/${made.id}`, body);
    expect(
      json<{ reason: string }>(await save({ revision: 1, answers: { key_concept: ["Nope"] } }))
        .reason,
    ).toBe("invalid");
    expect(
      json<{ revision: number }>(
        await save({
          revision: 1,
          weeks: 6,
          answers: { key_concept: ["Change"], soi: "Change shapes us" },
        }),
      ).revision,
    ).toBe(2);
    expect((await save({ revision: 1, title: "late" })).statusCode).toBe(409);
    // the MYP coordinator reads it and comments; another teacher does not
    expect(
      json<{ reason: string }>(
        await ben("POST", `/v1/courses/${course}/units/${made.id}/comments`, {
          body: "Add a debatable question",
        }),
      ).reason,
    ).toBe("not_found");
    await admin("POST", "/v1/school/positions", {
      principal: "iios-principal-teacher-2",
      kind: "coordinator",
      programme: myp,
    });
    expect(
      (
        await ben("POST", `/v1/courses/${course}/units/${made.id}/comments`, {
          body: "Add a debatable question",
        })
      ).statusCode,
    ).toBe(200);
    const units = json<CourseUnitsView>(await ben("GET", `/v1/courses/${course}/units`));
    expect(units).toMatchObject({
      canEdit: false,
      canComment: true,
      programme: expect.any(String),
    });
    expect(units.units[0]).toMatchObject({
      title: "Unit 1: Change",
      weeks: 6,
      answers: { key_concept: ["Change"] },
    });
    expect(units.units[0]!.comments.map((c) => c.body)).toEqual(["Add a debatable question"]);
    expect(
      json<{ ok: boolean }>(
        await ben("POST", `/v1/courses/${course}/units/${made.id}`, { revision: 2, title: "x" }),
      ).ok,
    ).toBe(false);
    // back to OGC's template; the unit keeps its answers
    expect(
      (await sam("POST", `/v1/school/unit-templates/${myp}`, { reset: true })).statusCode,
    ).toBe(200);
    expect(
      json<UnitTemplateView>(await sam("GET", `/v1/school/unit-templates/${myp}`)).custom,
    ).toBe(false);
    expect(
      (await sam("POST", `/v1/courses/${course}/units/${made.id}/delete`, {})).statusCode,
    ).toBe(200);
    const pos = json<SchoolPositions>(await admin("GET", "/v1/school/positions")).positions.find(
      (p) => p.principalId === "iios-principal-teacher-2",
    )!;
    await admin("POST", `/v1/school/positions/${pos.id}/end`, {});
  });

  it("K12-R-4: the academic manager sees every student; a coordinator the students of the programme", async () => {
    const admin = await as("iios-principal-admin-1");
    const ben = await as("iios-principal-teacher-2");
    const ids = async () =>
      new Set(json<StudentCard[]>(await ben("GET", "/v1/students")).map((c) => c.learnerId));
    const before = await ids();
    const inMyp = (
      await su.query(
        `select distinct e.learner_id from k12_enrolment e join k12_year y on y.id = e.year_id
          where y.is_current and y.programme_id = $1`,
        [myp],
      )
    ).rows.map((r) => r.learner_id as string);
    expect(inMyp.length).toBeGreaterThan(0);
    const all = (await su.query(`select id from learner where org_id = $1`, [NOVA])).rows.map(
      (r) => r.id as string,
    );
    const appoint = async (body: object) =>
      json<{ ok: boolean; id: string }>(await admin("POST", "/v1/school/positions", body)).id;
    const coord = await appoint({
      principal: "iios-principal-teacher-2",
      kind: "coordinator",
      programme: myp,
    });
    const asCoord = await ids();
    for (const l of inMyp) expect(asCoord.has(l)).toBe(true);
    for (const l of before) expect(asCoord.has(l)).toBe(true);
    await admin("POST", `/v1/school/positions/${coord}/end`, {});
    const am = await appoint({ principal: "iios-principal-teacher-2", kind: "academic_manager" });
    const asAm = await ids();
    const rostered = (
      await su.query(`select distinct r.learner_id from roster r where r.org_id = $1`, [NOVA])
    ).rows.map((r) => r.learner_id as string);
    for (const l of rostered) expect(asAm.has(l)).toBe(true);
    expect(asAm.size).toBeLessThanOrEqual(all.length);
    await admin("POST", `/v1/school/positions/${am}/end`, {});
    expect(await ids()).toEqual(before);
    // owner 26/12: "Open class" on Current students opens the class for staff and the coordinator
    // (Tara neither teaches nor co-teaches A2 Evening)
    const tara = await as(TARA_P);
    const prog = (
      await su.query(
        `select y.programme_id from k12_class k join k12_year y on y.id = k.year_id where k.class_id = $1`,
        [A2E],
      )
    ).rows[0]?.programme_id as string;
    expect(prog).toBeTruthy();
    const open = (p: string) => tara("GET", `/v1/classes/${A2E}/${p}`);
    expect((await open("sessions")).statusCode).toBe(404);
    expect((await (await as(SAM))("GET", `/v1/classes/${A2E}/sessions`)).statusCode).toBe(200);
    const c2 = await appoint({ principal: TARA_P, kind: "coordinator", programme: prog });
    expect((await open("sessions")).statusCode).toBe(200);
    expect((await open("attendance-summary")).statusCode).toBe(200);
    const info = json<ClassInfo>(await open("info"));
    expect(info).toMatchObject({
      id: A2E,
      name: "A2 Evening — Tue/Thu",
      school: { year: expect.any(String) },
    });
    expect(info.school!.subject.length).toBeGreaterThan(0);
    await admin("POST", `/v1/school/positions/${c2}/end`, {});
    expect((await open("sessions")).statusCode).toBe(404);
  });

  it("K12 class page: the class follows a course of its subject; its units, attendance grid", async () => {
    const sam = await as(SAM);
    const ben = await as("iios-principal-teacher-2"); // A2 Evening's teacher
    const tara = await as(TARA_P); // neither teaches nor co-teaches it
    const k = (
      await su.query(`select subject_id, grade_id from k12_class where class_id = $1`, [A2E])
    ).rows[0] as { subject_id: string; grade_id: string | null };
    const other = (
      await su.query(`select id from k12_subject where id <> $1 limit 1`, [k.subject_id])
    ).rows[0]!.id as string;
    const mk = async (title: string, subject: string) =>
      json<{ ref: string }>(await sam("POST", "/v1/courses", { title, school: { subject } })).ref;
    const plan = await mk("Ngữ văn — kế hoạch", k.subject_id);
    const wrong = await mk("Another subject", other);
    await sam("POST", `/v1/courses/${plan}/units`, { title: "Unit 1: Truyện", weeks: 4 });
    const v0 = json<ClassUnitsView>(await ben("GET", `/v1/classes/${A2E}/units`));
    expect(v0).toMatchObject({ k12: true, course: null, canChoose: true, units: [] });
    expect(v0.options.map((o) => o.ref)).toContain(plan);
    expect(v0.options.map((o) => o.ref)).not.toContain(wrong);
    expect((await tara("GET", `/v1/classes/${A2E}/units`)).statusCode).toBe(404);
    expect(
      json<{ reason: string }>(await ben("POST", `/v1/classes/${A2E}/course`, { ref: wrong }))
        .reason,
    ).toBe("not_this_subject");
    expect((await ben("POST", `/v1/classes/${A2E}/course`, { ref: plan })).statusCode).toBe(200);
    const v = json<ClassUnitsView>(await sam("GET", `/v1/classes/${A2E}/units`));
    expect(v.course?.ref).toBe(plan);
    expect(v.units).toMatchObject([{ title: "Unit 1: Truyện", weeks: 4, comments: 0 }]);
    expect(v.yearStartsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // a language-school class has no units tab content
    expect(json<ClassUnitsView>(await sam("GET", `/v1/classes/${B1E}/units`)).k12).toBe(false);
    expect((await sam("POST", `/v1/classes/${A2E}/course`, { ref: null })).statusCode).toBe(200);
    expect(json<ClassUnitsView>(await sam("GET", `/v1/classes/${A2E}/units`)).course).toBeNull();
    const g = json<ClassAttendanceGrid>(await sam("GET", `/v1/classes/${A2E}/attendance-grid`));
    expect(g.rows.length).toBeGreaterThan(0);
    for (const r of g.rows) expect(r.marks).toHaveLength(g.sessions.length);
    expect((await tara("GET", `/v1/classes/${A2E}/attendance-grid`)).statusCode).toBe(404);
  });

  it("CP-1: criteria by subject (MYP A–D by subject group); a Subject Lead changes their group's", async () => {
    const admin = await as("iios-principal-admin-1");
    const tara = await as(TARA_P);
    const BEN_P = "iios-principal-teacher-2";
    const coord = json<{ id: string }>(
      await admin("POST", "/v1/school/positions", {
        principal: TARA_P,
        kind: "coordinator",
        programme: myp,
      }),
    ).id;
    let lead = "";
    try {
      const subject = async (name: string, group: string) =>
        json<{ id: string }>(
          await tara("POST", "/v1/school/subjects", { programmeId: myp, name, group }),
        ).id;
      const litt = await subject("CP1 English", "Language and Literature");
      const robo = await subject("CP1 Robotics", "Design");
      await subject("CP1 Club", "CP1 Extra");
      // CP-1b: a subject named after its group (ManageBac "Subject groups"), and the projects
      const named = async (name: string, group: string) => {
        const had = (
          await su.query("select id from k12_subject where programme_id = $1 and name = $2", [
            myp,
            name,
          ])
        ).rows[0]?.id as string | undefined;
        if (!had) return subject(name, group);
        await su.query("update k12_subject set group_name = $2, active = true where id = $1", [
          had,
          group,
        ]);
        await su.query("update k12_criterion set active = false where subject_id = $1", [had]);
        return had;
      };
      const sci = await named("Sciences", "CP1 Subject groups");
      const pp = await named("Personal Project", "CP1 Core");
      await named("Service as Action", "CP1 Core");
      // a Subject Lead of a group, appointed by the programme's coordinator, not by a teacher
      const ben0 = await as(BEN_P);
      expect(
        (
          await ben0("POST", "/v1/school/positions", {
            principal: BEN_P,
            kind: "subject_lead",
            programme: myp,
            group: "language and literature",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        json<{ reason: string }>(
          await tara("POST", "/v1/school/positions", {
            principal: BEN_P,
            kind: "subject_lead",
            programme: myp,
          }),
        ).reason,
      ).toBe("invalid");
      lead = json<{ id: string }>(
        await tara("POST", "/v1/school/positions", {
          principal: BEN_P,
          kind: "subject_lead",
          programme: myp,
          group: "language and literature",
        }),
      ).id;
      const list = json<SchoolPositions>(await tara("GET", "/v1/school/positions"));
      expect(list.positions.find((p) => p.id === lead)).toMatchObject({
        kind: "subject_lead",
        subjectGroup: "Language and Literature",
      });
      expect(list.subjectLeadProgrammes).toEqual([myp]);
      const ben = await as(BEN_P);
      expect((await overview(ben)).scope?.leads).toEqual([
        { programmeId: myp, subjectId: null, group: "Language and Literature" },
      ]);
      // the MYP criteria by subject group, once; a group IB has no criteria for is reported
      const pre = json<{ added: number; subjects: number; unmatched: string[] }>(
        await tara("POST", "/v1/school/criteria/myp-preset", { programmeId: myp }),
      );
      expect(pre.added).toBeGreaterThanOrEqual(8);
      expect(pre.unmatched).toContain("CP1 Extra");
      expect(pre.unmatched).toContain("CP1 Core"); // Service as Action has no criteria
      expect(pre.unmatched).not.toContain("CP1 Subject groups");
      const again = json<{ added: number }>(
        await tara("POST", "/v1/school/criteria/myp-preset", { programmeId: myp }),
      );
      expect(again.added).toBe(0);
      const view = json<CriteriaView>(await ben("GET", `/v1/school/criteria?programme=${myp}`));
      const l = view.subjects.find((x) => x.id === litt)!;
      expect(l.canEdit).toBe(true);
      expect(l.criteria.map((c) => [c.code, c.name, c.scale])).toEqual([
        ["A", "Analysing", "myp_0_8"],
        ["B", "Organizing", "myp_0_8"],
        ["C", "Producing text", "myp_0_8"],
        ["D", "Using language", "myp_0_8"],
      ]);
      expect(view.subjects.find((x) => x.id === robo)!.canEdit).toBe(false);
      expect(view.subjects.find((x) => x.id === sci)!.criteria.map((c) => c.name)).toEqual([
        "Knowing and understanding",
        "Inquiring and designing",
        "Processing and evaluating",
        "Reflecting on the impacts of science",
      ]);
      expect(view.subjects.find((x) => x.id === pp)!.criteria.map((c) => c.code + c.name)).toEqual([
        "APlanning",
        "BApplying skills",
        "CReflecting",
      ]);
      // the Subject Lead changes their group's criteria only
      const add = (c: Call, subjectId: string, code: string) =>
        c("POST", "/v1/school/criteria", { subjectId, code, name: "Extra", scale: "myp_0_8" });
      expect((await add(ben, robo, "E")).statusCode).toBe(403);
      expect((await add(ben, litt, "a")).statusCode).toBe(409);
      const e = json<{ id: string }>(await add(ben, litt, "E")).id;
      expect(
        (await ben("POST", `/v1/school/criteria/${e}`, { name: "Interdisciplinary" })).statusCode,
      ).toBe(200);
      expect((await ben("POST", `/v1/school/criteria/${e}`, { remove: true })).statusCode).toBe(
        200,
      );
      expect(
        json<CriteriaView>(await ben("GET", `/v1/school/criteria?programme=${myp}`))
          .subjects.find((x) => x.id === litt)!
          .criteria.map((c) => c.code),
      ).toEqual(["A", "B", "C", "D"]);
      // ending the role takes it away
      expect((await tara("POST", `/v1/school/positions/${lead}/end`, {})).statusCode).toBe(200);
      lead = "";
      expect((await add(await as(BEN_P), litt, "F")).statusCode).toBe(403);
    } finally {
      if (lead)
        await su.query(
          "update k12_position set ended_at = now(), ended_by = 'test' where id = $1",
          [lead],
        );
      await su.query("update k12_position set ended_at = now(), ended_by = 'test' where id = $1", [
        coord,
      ]);
    }
  });

  it("CP-2: the coordinator's frame, the Subject Lead's year plan, checked, submitted, approved", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    const BEN_P = "iios-principal-teacher-2";
    const coord = json<{ id: string }>(
      await admin("POST", "/v1/school/positions", {
        principal: TARA_P,
        kind: "coordinator",
        programme: myp,
      }),
    ).id;
    let lead = "";
    try {
      const o = await overview(sam);
      const g = o.programmes.find((p) => p.id === myp)!.grades[0]!;
      const subjectId = json<{ id: string }>(
        await tara("POST", "/v1/school/subjects", {
          programmeId: myp,
          name: "CP2 Maths",
          group: "Mathematics",
          grades: [g.number],
        }),
      ).id;
      lead = json<{ id: string }>(
        await tara("POST", "/v1/school/positions", {
          principal: BEN_P,
          kind: "subject_lead",
          programme: myp,
          subject: subjectId,
        }),
      ).id;
      const ben = await as(BEN_P);
      const crit = async (code: string) =>
        json<{ id: string }>(
          await tara("POST", "/v1/school/criteria", {
            subjectId,
            code,
            name: `Crit ${code}`,
            scale: "myp_0_8",
          }),
        ).id;
      const cA = await crit("A");
      await crit("B");
      const place = { yearId: myp26, subjectId, gradeId: g.id };
      // the frame: the coordinator only
      const frame = { ...place, unitsMin: 2, weeks: 6, summativeMin: 1, submitBy: "2020-01-01" };
      expect((await ben("POST", "/v1/school/frames", frame)).statusCode).toBe(403);
      expect((await tara("POST", "/v1/school/frames", frame)).statusCode).toBe(200);
      expect((await tara("POST", "/v1/school/frames", { ...frame, unitsMax: 1 })).statusCode).toBe(
        422,
      );
      // the plan: a course of the subject, picked by the Subject Lead
      const other = json<{ ref: string }>(
        await sam("POST", "/v1/courses", {
          title: "Not this subject",
          school: {
            subject: o.subjects.find((x) => x.programmeId === myp && x.id !== subjectId)!.id,
          },
        }),
      ).ref;
      expect(
        json<{ reason: string }>(
          await ben("POST", "/v1/school/plans", { ...place, courseRef: other }),
        ).reason,
      ).toBe("course_not_of_subject");
      const ref = json<{ ref: string }>(
        await sam("POST", "/v1/courses", {
          title: "CP2 plan",
          school: { subject: subjectId, grade: g.id },
        }),
      ).ref;
      const planId = json<{ id: string }>(
        await ben("POST", "/v1/school/plans", { ...place, courseRef: ref }),
      ).id;
      expect((await ben("POST", "/v1/school/plans", { ...place, courseRef: ref })).statusCode).toBe(
        409,
      );
      const view = async () => json<PlansView>(await ben("GET", `/v1/school/plans?year=${myp26}`));
      let v = await view();
      expect(v.canFrame).toBe(false);
      expect(v.canPlan).toEqual([subjectId]);
      expect(v.rows).toContainEqual(expect.objectContaining({ subjectId, gradeId: g.id }));
      let p = v.plans.find((x) => x.id === planId)!;
      expect(p).toMatchObject({ state: "draft", courseTitle: "CP2 plan" });
      expect(p.check.units).toMatchObject({ n: 0, min: 2, ok: false });
      expect(p.check.late.submit).toBe(true);
      // two units of 3 weeks; the first assesses A summatively
      const u1 = json<{ id: string }>(
        await sam("POST", `/v1/courses/${ref}/units`, { title: "One", weeks: 3 }),
      ).id;
      await sam("POST", `/v1/courses/${ref}/units`, { title: "Two", weeks: 3 });
      expect(
        (
          await sam("POST", `/v1/courses/${ref}/units/${u1}`, {
            revision: 1,
            summativeCriteria: [randomUUID()],
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await sam("POST", `/v1/courses/${ref}/units/${u1}`, {
            revision: 1,
            summativeCriteria: [cA],
          })
        ).statusCode,
      ).toBe(200);
      p = (await view()).plans.find((x) => x.id === planId)!;
      expect(p.check.units.ok).toBe(true);
      expect(p.check.weeks).toMatchObject({ n: 6, target: 6, ok: true });
      expect(p.check.criteria.map((c) => [c.code, c.n, c.ok])).toEqual([
        ["A", 1, true],
        ["B", 0, false],
      ]);
      // submitted by the lead, sent back by the coordinator (with a note), approved by another
      const step = (c: Call, body: object) => c("POST", `/v1/school/plans/${planId}`, body);
      expect((await step(ben, { action: "submit" })).statusCode).toBe(200);
      expect((await step(ben, { action: "approve" })).statusCode).toBe(403);
      expect(json<{ reason: string }>(await step(tara, { action: "return" })).reason).toBe(
        "note_required",
      );
      expect((await step(tara, { action: "return", note: "Add B" })).statusCode).toBe(200);
      expect((await view()).plans.find((x) => x.id === planId)).toMatchObject({
        state: "draft",
        returnNote: "Add B",
      });
      expect((await step(tara, { action: "submit" })).statusCode).toBe(200);
      expect(json<{ reason: string }>(await step(tara, { action: "approve" })).reason).toBe(
        "own_step",
      );
      expect(json<{ ok: boolean }>(await step(admin, { action: "approve" })).ok).toBe(true);
      v = await view();
      expect(v.plans.find((x) => x.id === planId)).toMatchObject({
        state: "approved",
        returnNote: null,
      });
      expect((await step(tara, { action: "archive" })).statusCode).toBe(200);
      expect((await view()).plans.find((x) => x.id === planId)).toBeUndefined();
    } finally {
      for (const id of [lead, coord].filter(Boolean))
        await su.query(
          "update k12_position set ended_at = now(), ended_by = 'test' where id = $1 and ended_at is null",
          [id],
        );
    }
  });

  it("CP-2b: a plan from this year's ManageBac units; next year's plan from it", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    const coord = json<{ id: string }>(
      await admin("POST", "/v1/school/positions", {
        principal: TARA_P,
        kind: "coordinator",
        programme: myp,
      }),
    ).id;
    try {
      const o = await overview(sam);
      const g = o.programmes.find((p) => p.id === myp)!.grades[1]!;
      const subjectId = json<{ id: string }>(
        await tara("POST", "/v1/school/subjects", {
          programmeId: myp,
          name: "CP2b Sciences",
          group: "Sciences",
          grades: [g.number],
        }),
      ).id;
      const y = (
        await su.query(
          "select to_char(starts_on, 'YYYY-MM-DD') s, to_char(ends_on, 'YYYY-MM-DD') e from k12_year where id = $1",
          [myp26],
        )
      ).rows[0] as { s: string; e: string };
      // the subject's ManageBac course with two units: one of this year, one long gone
      const mbRef = json<{ ref: string }>(
        await sam("POST", "/v1/courses", {
          title: "ManageBac units",
          school: { subject: subjectId, grade: g.id },
        }),
      ).ref;
      await su.query(
        "insert into k12_mb_course (org_id, subject_id, grade_id, course_ref) values ($1, $2, $3, $4)",
        [NOVA, subjectId, g.id, mbRef],
      );
      const mbUnit = async (title: string, start: string, n: number) => {
        const id = randomUUID();
        await su.query(
          `insert into k12_unit (org_id, id, course_ref, title, position, weeks, answers, created_by, updated_by,
             updated_by_name, updated_at, source, ext_id, starts_on, extra)
           values ($1, $2, $3, $4, $5, 4, '{"soi":"Planned in ManageBac"}', 'mb', 'mb', 'ManageBac', now(),
             'managebac', $6, $7, '{"more":[{"title":"Notes","text":"From MB"}]}')`,
          [NOVA, id, mbRef, title, n, `cp2b-${n}`, start],
        );
        return id;
      };
      const now = await mbUnit("Cells", addDaysTo(y.s, 14), 1);
      const old = await mbUnit("Old unit", "2018-09-01", 2);
      const tq = `year=${myp26}&subject=${subjectId}&grade=${g.id}`;
      const offered = json<{ units: { id: string; thisYear: boolean }[] }>(
        await tara("GET", `/v1/school/plans/managebac-units?${tq}`),
      ).units;
      expect(offered.map((u) => [u.id, u.thisYear])).toEqual([
        [old, false],
        [now, true],
      ]);
      const place = { yearId: myp26, subjectId, gradeId: g.id };
      expect(
        json<{ reason: string }>(
          await tara("POST", "/v1/school/plans/from-managebac", {
            ...place,
            unitIds: [randomUUID()],
          }),
        ).reason,
      ).toBe("not_of_subject");
      const made = json<{ ok: boolean; id: string; courseRef: string; units: number }>(
        await tara("POST", "/v1/school/plans/from-managebac", { ...place, unitIds: [now] }),
      );
      expect(made).toMatchObject({ ok: true, units: 1 });
      expect(
        (await tara("POST", "/v1/school/plans/from-managebac", { ...place, unitIds: [now] }))
          .statusCode,
      ).toBe(409);
      // the copy is an OGC unit (editable), with its planner and start
      const copied = json<CourseUnitsView>(
        await tara("GET", `/v1/courses/${made.courseRef}/units`),
      ).units;
      expect(copied).toHaveLength(1);
      expect(copied[0]).toMatchObject({
        title: "Cells",
        startsOn: addDaysTo(y.s, 14),
        answers: { soi: "Planned in ManageBac" },
      });
      expect(copied[0]!.source).toBeUndefined();
      expect(copied[0]!.more).toEqual([{ title: "Notes", text: "From MB" }]);
      // next year: same programme, later; the units move with the year
      const next = json<{ id: string }>(
        await admin("POST", "/v1/school/years", {
          programmeId: myp,
          label: "CP2b next",
          startsOn: addDaysTo(y.s, 364),
          endsOn: addDaysTo(y.e, 364),
        }),
      ).id;
      expect(
        json<{ reason: string }>(
          await tara("POST", `/v1/school/plans/${made.id}/next`, { yearId: myp26 }),
        ).reason,
      ).toBe("not_a_later_year");
      const n2 = json<{ ok: boolean; courseRef: string }>(
        await tara("POST", `/v1/school/plans/${made.id}/next`, { yearId: next }),
      );
      expect(n2.ok).toBe(true);
      const moved = json<CourseUnitsView>(
        await tara("GET", `/v1/courses/${n2.courseRef}/units`),
      ).units;
      expect(moved[0]).toMatchObject({ title: "Cells", startsOn: addDaysTo(y.s, 14 + 364) });
      const pv = json<PlansView>(await tara("GET", `/v1/school/plans?year=${next}`));
      expect(pv.plans.find((p) => p.courseRef === n2.courseRef)).toMatchObject({ state: "draft" });
    } finally {
      await su.query(
        "update k12_position set ended_at = now(), ended_by = 'test' where id = $1 and ended_at is null",
        [coord],
      );
    }
  });

  it("CP-3: a class's tasks linked to units and criteria; OGC suggests, a teacher accepts", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    const ben = await as("iios-principal-teacher-2"); // A2 Evening's teacher
    const k = (
      await su.query(
        `select k.subject_id, to_char(y.starts_on, 'YYYY-MM-DD') as starts
           from k12_class k join k12_year y on y.id = k.year_id where k.class_id = $1`,
        [A2E],
      )
    ).rows[0] as { subject_id: string; starts: string };
    const ref = json<{ ref: string }>(
      await sam("POST", "/v1/courses", { title: "CP3 plan", school: { subject: k.subject_id } }),
    ).ref;
    const unit = json<{ id: string }>(
      await sam("POST", `/v1/courses/${ref}/units`, { title: "Essays", weeks: 4 }),
    ).id;
    expect((await sam("POST", `/v1/classes/${A2E}/course`, { ref })).statusCode).toBe(200);
    const critA = json<{ id: string }>(
      await admin("POST", "/v1/school/criteria", {
        subjectId: k.subject_id,
        code: "A",
        name: "CP3 Analysing",
        scale: "myp_0_8",
      }),
    ).id;
    const mbTask = randomUUID();
    await su.query(
      `insert into k12_task (org_id, id, class_id, source, ext_id, title, kind, category, due_at, notes, fetched_at)
       values ($1, $2, $3, 'managebac', 'cp3-1', 'Essay (Criterion A)', 'summative', null, $4, null, now())`,
      [NOVA, mbTask, A2E, `${addDaysTo(k.starts, 7)}T05:00:00Z`],
    );
    try {
      const view = async () => json<ClassTasksView>(await ben("GET", `/v1/classes/${A2E}/tasks`));
      let v = await view();
      expect(v.canEdit).toBe(true);
      expect(v.units.map((u) => [u.id, u.from])).toEqual([[unit, k.starts]]);
      expect(v.tasks.find((x) => x.id === mbTask)).toMatchObject({
        source: "managebac",
        unitId: null,
        suggestion: { unitId: unit, criteria: [critA] },
      });
      // a teacher of another class may not; the class's teacher accepts
      expect((await tara("POST", `/v1/classes/${A2E}/tasks/accept`, {})).statusCode).toBe(403);
      expect(
        json<{ linked: number }>(await ben("POST", `/v1/classes/${A2E}/tasks/accept`, {})).linked,
      ).toBe(1);
      v = await view();
      expect(v.tasks.find((x) => x.id === mbTask)).toMatchObject({
        unitId: unit,
        criteria: [critA],
        suggestion: null,
      });
      // ManageBac's own fields stay ManageBac's; the link is OGC's
      expect(
        json<{ reason: string }>(
          await ben("POST", `/v1/classes/${A2E}/tasks/${mbTask}`, { title: "x" }),
        ).reason,
      ).toBe("from_managebac");
      expect(
        (await ben("POST", `/v1/classes/${A2E}/tasks/${mbTask}`, { criteria: [] })).statusCode,
      ).toBe(200);
      expect(
        (await ben("POST", `/v1/classes/${A2E}/tasks/${mbTask}`, { unitId: randomUUID() }))
          .statusCode,
      ).toBe(422);
      // an OGC task of the class
      const own = json<{ id: string }>(
        await ben("POST", `/v1/classes/${A2E}/tasks`, {
          title: "Quiz",
          kind: "formative",
          unitId: unit,
          criteria: [critA],
          dueAt: `${addDaysTo(k.starts, 10)}T05:00:00.000Z`,
        }),
      ).id;
      v = await view();
      expect(v.tasks.find((x) => x.id === own)).toMatchObject({
        source: "ogc",
        unitId: unit,
        criteria: [critA],
      });
      expect(
        (await ben("POST", `/v1/classes/${A2E}/tasks/${own}`, { title: "Quiz 1" })).statusCode,
      ).toBe(200);
      expect(
        (await ben("POST", `/v1/classes/${A2E}/tasks/${own}`, { remove: true })).statusCode,
      ).toBe(200);
      expect((await view()).tasks.find((x) => x.id === own)).toBeUndefined();

      // K12-3b: grading an OGC task; families see it once published
      const linh = (
        await su.query("select id from learner where principal_id = 'iios-principal-learner-1'")
      ).rows[0].id as string;
      await su.query(
        "insert into roster (org_id, class_id, learner_id) values ($1, $2, $3) on conflict do nothing",
        [NOVA, A2E, linh],
      );
      const essay = json<{ id: string }>(
        await ben("POST", `/v1/classes/${A2E}/tasks`, {
          title: "Essay",
          kind: "summative",
          criteria: [critA],
        }),
      ).id;
      const paper = json<{ id: string }>(
        await ben("POST", `/v1/classes/${A2E}/tasks`, {
          title: "Paper 1",
          kind: "summative",
          maxPoints: 40,
          boundaries: [
            { grade: "7", min: 33 },
            { grade: "6", min: 28 },
            { grade: "5", min: 22 },
          ],
        }),
      ).id;
      const grade = (task: string, results: object[]) =>
        ben("POST", `/v1/classes/${A2E}/tasks/${task}/results`, { results });
      const reason = async (r: ReturnType<typeof grade>) =>
        json<{ reason: string }>(await r).reason;
      expect(
        await reason(
          grade(essay, [{ learnerId: linh, status: "graded", levels: [{ code: "A", score: 9 }] }]),
        ),
      ).toBe("level_out_of_scale");
      expect(
        await reason(
          grade(essay, [{ learnerId: linh, status: "graded", levels: [{ code: "B", score: 3 }] }]),
        ),
      ).toBe("criterion_not_of_task");
      expect(await reason(grade(essay, [{ learnerId: "nobody", status: "na" }]))).toBe(
        "not_in_class",
      );
      expect(await reason(grade(mbTask, [{ learnerId: linh, status: "na" }]))).toBe(
        "from_managebac",
      );
      expect(await reason(grade(paper, [{ learnerId: linh, status: "graded", points: 41 }]))).toBe(
        "points_over_max",
      );
      expect(
        (
          await grade(essay, [
            {
              learnerId: linh,
              status: "graded",
              levels: [{ code: "a", score: 6 }],
              comment: "Clear",
            },
          ])
        ).statusCode,
      ).toBe(200);
      expect(
        (await grade(paper, [{ learnerId: linh, status: "graded", points: 35 }])).statusCode,
      ).toBe(200);
      const book = json<ClassGradebook>(await ben("GET", `/v1/classes/${A2E}/gradebook`));
      expect(book.tasks.find((x) => x.id === essay)).toMatchObject({
        criteria: [{ code: "A", scale: "myp_0_8" }],
        publishedAt: null,
      });
      expect(book.cells.find((c) => c.taskId === paper && c.learnerId === linh)).toMatchObject({
        points: 35,
        maxPoints: 40,
        mark: "7",
        source: "ogc",
      });
      // nothing shows before the teacher publishes; then the learner and their guardian see it
      const me = await as("iios-principal-learner-1");
      const mai = await as("iios-principal-guardian-1");
      const mine = async (c: Call) =>
        json<MyResults>(await c("GET", "/v1/me/results")).learners.find((l) => l.id === linh)!
          .results;
      expect(await mine(me)).toEqual([]);
      expect(
        (await tara("POST", `/v1/classes/${A2E}/tasks/${essay}/publish`, { publish: true }))
          .statusCode,
      ).toBe(403);
      expect(
        (await ben("POST", `/v1/classes/${A2E}/tasks/${essay}/publish`, { publish: true }))
          .statusCode,
      ).toBe(200);
      expect(await mine(me)).toEqual([
        expect.objectContaining({
          title: "Essay",
          levels: [{ code: "A", name: "CP3 Analysing", label: "6" }],
          comment: "Clear",
        }),
      ]);
      expect((await mine(mai)).map((x) => x.title)).toEqual(["Essay"]);
      expect((await sam("GET", "/v1/me/results")).statusCode).toBe(403);
      expect(
        (await ben("POST", `/v1/classes/${A2E}/tasks/${essay}/publish`, { publish: false }))
          .statusCode,
      ).toBe(200);
      expect(await mine(mai)).toEqual([]);

      // K12-3c: term grades — OGC suggests from the term's results, the teacher sets and finalises
      const yr = (await su.query("select year_id from k12_class where class_id = $1", [A2E]))
        .rows[0].year_id as string;
      let termId = (
        await su.query("select id from k12_term where year_id = $1 order by starts_on limit 1", [
          yr,
        ])
      ).rows[0]?.id as string | undefined;
      if (!termId) {
        termId = randomUUID();
        await su.query(
          "insert into k12_term (org_id, id, year_id, label, starts_on, ends_on) select org_id, $2, id, 'CP3 term', starts_on, ends_on from k12_year where id = $1",
          [yr, termId],
        );
      }
      const tFrom = (
        await su.query("select to_char(starts_on, 'YYYY-MM-DD') d from k12_term where id = $1", [
          termId,
        ])
      ).rows[0].d as string;
      await su.query("update k12_task set due_at = $2 where id = $1", [
        essay,
        `${addDaysTo(tFrom, 3)}T05:00:00Z`,
      ]);
      const tg = async (c: Call) =>
        json<ClassTermGrades>(await c("GET", `/v1/classes/${A2E}/term-grades?term=${termId}`));
      let tgv = await tg(ben);
      expect(tgv.term?.id).toBe(termId);
      const row = tgv.rows.find((r) => r.learnerId === linh)!;
      expect(row.levels.A).toMatchObject({ set: null, suggested: 6 });
      expect(row.levels.A!.evidence).toEqual([
        expect.objectContaining({ task: "Essay", score: 6 }),
      ]);
      // another class's teacher does not see this class at all
      expect((await tara("GET", `/v1/classes/${A2E}/term-grades?term=${termId}`)).statusCode).toBe(
        404,
      );
      const setTg = (body: object) =>
        ben("POST", `/v1/classes/${A2E}/term-grades`, { term: termId, ...body });
      expect(
        json<{ reason: string }>(
          await setTg({ rows: [{ learnerId: linh, levels: [{ code: "A", score: 9 }] }] }),
        ).reason,
      ).toBe("level_out_of_scale");
      expect(
        json<{ reason: string }>(
          await setTg({ rows: [{ learnerId: linh, levels: [{ code: "Z", score: 1 }] }] }),
        ).reason,
      ).toBe("criterion_not_of_subject");
      expect(
        (
          await setTg({
            rows: [{ learnerId: linh, levels: [{ code: "a", score: 7 }], comment: "Steady" }],
            finalise: true,
          })
        ).statusCode,
      ).toBe(200);
      tgv = await tg(ben);
      expect(tgv.rows.find((r) => r.learnerId === linh)).toMatchObject({
        state: "final",
        comment: "Steady",
        levels: { A: { set: 7, suggested: 6 } },
      });
      expect(
        json<{ reason: string }>(
          await setTg({ rows: [{ learnerId: linh, levels: [{ code: "A", score: 5 }] }] }),
        ).reason,
      ).toBe("final");
      expect(
        (
          await setTg({
            rows: [{ learnerId: linh, levels: [{ code: "A", score: 5 }] }],
            reopen: [linh],
          })
        ).statusCode,
      ).toBe(200);
      expect((await tg(ben)).rows.find((r) => r.learnerId === linh)!.state).toBe("draft");
      // the coordinator's view of the year
      const st = json<TermGradesStatus>(
        await admin("GET", `/v1/school/term-grades?year=${yr}&term=${termId}`),
      );
      expect(st.classes.find((c) => c.classId === A2E)).toMatchObject({ draft: 1, final: 0 });
      expect((await tara("GET", `/v1/school/term-grades?year=${yr}`)).statusCode).toBe(403);

      // RC-1: a report period set by the academic manager; the checks before the cards; a card
      const rp = json<{ id: string }>(
        await admin("POST", "/v1/school/report-periods", {
          yearId: yr,
          termId,
          label: "Quarter 1",
          kind: "interim",
          closesOn: "2027-01-10",
          releasesOn: "2027-01-15",
        }),
      ).id;
      expect(
        (
          await ben("POST", "/v1/school/report-periods", {
            yearId: yr,
            termId,
            label: "x",
            kind: "interim",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        json<{ reason: string }>(
          await admin("POST", "/v1/school/report-periods", {
            yearId: yr,
            termId,
            label: "Bad",
            kind: "term",
            closesOn: "2027-01-10",
            releasesOn: "2027-01-01",
          }),
        ).reason,
      ).toBe("release_before_close");
      const pv = json<ReportPeriodsView>(
        await admin("GET", `/v1/school/report-periods?year=${yr}`),
      );
      expect(pv.canManage).toBe(true);
      expect(pv.periods.find((p) => p.id === rp)).toMatchObject({
        label: "Quarter 1",
        closesOn: "2027-01-10",
        sections: { homeroom: true, finalGrade: false, attendance: true },
      });
      const gradeId = (
        await su.query(
          "select g.id from k12_grade g join k12_year y on y.programme_id = g.programme_id where y.id = $1 order by g.number limit 1",
          [yr],
        )
      ).rows[0].id as string;
      await su.query(
        "insert into k12_enrolment (org_id, learner_id, year_id, grade_id, created_by, created_at) values ($1, $2, $3, $4, 'test', now()) on conflict do nothing",
        [NOVA, linh, yr, gradeId],
      );
      const subjectName = (
        await su.query(
          "select s.name from k12_class k join k12_subject s on s.id = k.subject_id where k.class_id = $1",
          [A2E],
        )
      ).rows[0].name as string;
      const issuesOf = async () =>
        json<ReportLearners>(
          await admin("GET", `/v1/school/report-periods/${rp}/learners`),
        ).rows.find((r) => r.learnerId === linh)!.issues;
      expect(await issuesOf()).toEqual(
        expect.arrayContaining([
          { code: "grade_not_final", subject: subjectName },
          { code: "comment_missing", subject: subjectName },
        ]),
      );
      // a comment naming another learner of the class is caught
      const other = (
        await su.query(
          "select l.display_name from roster r join learner l on l.id = r.learner_id where r.class_id = $1 and l.id <> $2 limit 1",
          [A2E, linh],
        )
      ).rows[0].display_name as string;
      await setTg({
        rows: [
          {
            learnerId: linh,
            levels: [{ code: "A", score: 5 }],
            comment: `Works well with ${other}`,
          },
        ],
        finalise: true,
      });
      const after = await issuesOf();
      expect(after).toContainEqual({ code: "other_name", subject: subjectName, name: other });
      expect(after.filter((i) => "subject" in i && i.subject === subjectName)).toHaveLength(1);
      // the homeroom comment, the learner's other classes and unmarked sessions are checked too
      expect(after.map((i) => i.code)).toEqual(
        expect.arrayContaining(["homeroom_comment_missing", "attendance_unmarked"]),
      );
      const card = json<ReportCard>(
        await admin("GET", `/v1/school/report-periods/${rp}/cards/${linh}`),
      );
      expect(card.subjects.find((x) => x.classId === A2E)).toMatchObject({
        criteria: [{ code: "A", level: "5" }],
        state: "final",
      });
      expect((await ben("GET", `/v1/school/report-periods/${rp}/learners`)).statusCode).toBe(403);
      expect(
        (
          await admin("POST", `/v1/school/report-periods/${rp}/homeroom-comment`, {
            learnerId: linh,
            comment: "A kind classmate",
          })
        ).statusCode,
      ).toBe(200);
      expect((await issuesOf()).map((i) => i.code)).not.toContain("homeroom_comment_missing");
      expect(
        json<ReportCard>(await admin("GET", `/v1/school/report-periods/${rp}/cards/${linh}`))
          .homeroom?.comment,
      ).toBe("A kind classmate");

      // RC-2: approve, release, the family sees it, reissue with a reason
      const RC = "l-rc2-test";
      await su.query(
        "insert into learner (org_id, id, display_name) values ($1, $2, 'Rc Two Tester')",
        [NOVA, RC],
      );
      await su.query(
        "insert into k12_enrolment (org_id, learner_id, year_id, grade_id, created_by, created_at) values ($1, $2, $3, $4, 'test', now())",
        [NOVA, RC, yr, gradeId],
      );
      await su.query("insert into roster (org_id, class_id, learner_id) values ($1, $2, $3)", [
        NOVA,
        A2E,
        RC,
      ]);
      await su.query(
        "insert into guardian_link (org_id, guardian_principal_id, learner_id) values ($1, 'iios-principal-guardian-1', $2)",
        [NOVA, RC],
      );
      await su.query(
        "insert into attendance (org_id, session_id, learner_id, mark, marked_by) select org_id, id, $2, 'present', 'test' from session where class_id = $1 and at < now()",
        [A2E, RC],
      );
      expect(
        (
          await setTg({
            rows: [
              {
                learnerId: RC,
                levels: [{ code: "A", score: 6 }],
                comment: "Steady work this quarter",
              },
            ],
            finalise: true,
          })
        ).statusCode,
      ).toBe(200);
      const rp2 = json<{ id: string }>(
        await admin("POST", "/v1/school/report-periods", {
          yearId: yr,
          termId,
          label: "Quarter 2",
          kind: "interim",
          seq: 2,
        }),
      ).id;
      const rowOf = async (period: string, learner: string) =>
        json<ReportLearners>(
          await admin("GET", `/v1/school/report-periods/${period}/learners`),
        ).rows.find((r) => r.learnerId === learner)!;
      expect((await rowOf(rp2, RC)).issues).toEqual([]);
      expect(
        (await ben("POST", `/v1/school/report-periods/${rp2}/approve`, { learnerIds: [RC] }))
          .statusCode,
      ).toBe(403);
      const ap = json<{ approved: number; held: { learnerId: string; reason: string }[] }>(
        await admin("POST", `/v1/school/report-periods/${rp2}/approve`, { learnerIds: [linh, RC] }),
      );
      expect(ap).toMatchObject({ approved: 1, held: [{ learnerId: linh, reason: "issues" }] });
      expect((await rowOf(rp2, RC)).state).toMatchObject({ approved: true, version: null });
      // not before the release date the academic manager set
      expect(
        json<{ reason: string }>(
          await admin("POST", `/v1/school/report-periods/${rp}/release`, { learnerIds: [RC] }),
        ).reason,
      ).toBe("before_release_date");
      const rel = async (body: object) =>
        json<{ released: number; held: { reason: string }[] }>(
          await admin("POST", `/v1/school/report-periods/${rp2}/release`, body),
        );
      expect(await rel({ learnerIds: [RC] })).toMatchObject({ released: 1 });
      expect((await rel({ learnerIds: [RC] })).held).toEqual([
        { learnerId: RC, reason: "already_released" },
      ]);
      const cards = json<MyReportCards>(await mai("GET", "/v1/me/report-cards")).learners.find(
        (l) => l.id === RC,
      )!;
      expect(cards.cards).toMatchObject([{ period: "Quarter 2", version: 1 }]);
      const v1 = cards.cards[0]!.id;
      const seen = json<ReportCard>(await mai("GET", `/v1/me/report-cards/${v1}`));
      expect(seen.released?.version).toBe(1);
      expect(seen.issues).toEqual([]);
      expect(seen.subjects.find((x) => x.classId === A2E)?.criteria).toEqual([
        expect.objectContaining({ code: "A", level: "6" }),
      ]);
      expect((await tara("GET", "/v1/me/report-cards")).statusCode).toBe(403);
      // a released version is never changed
      await expect(su.query("update k12_report_release set reason = 'changed'")).rejects.toThrow(
        /reissue/,
      );
      // the grade is reopened and changed: the approval and the release no longer hold
      expect(
        (
          await setTg({
            rows: [
              {
                learnerId: RC,
                levels: [{ code: "A", score: 7 }],
                comment: "Steady work this quarter",
              },
            ],
            reopen: [RC],
            finalise: true,
          })
        ).statusCode,
      ).toBe(200);
      expect((await rowOf(rp2, RC)).state).toMatchObject({
        approved: false,
        changedSinceApproval: true,
        version: 1,
        changedSinceRelease: true,
      });
      expect((await rel({ learnerIds: [RC] })).held).toEqual([
        { learnerId: RC, reason: "changed_since_approval" },
      ]);
      await admin("POST", `/v1/school/report-periods/${rp2}/approve`, { learnerIds: [RC] });
      expect((await rel({ learnerIds: [RC] })).held).toEqual([
        { learnerId: RC, reason: "reason_required" },
      ]);
      expect(await rel({ learnerIds: [RC], reason: "Criterion A corrected" })).toMatchObject({
        released: 1,
      });
      const again = json<MyReportCards>(await mai("GET", "/v1/me/report-cards")).learners.find(
        (l) => l.id === RC,
      )!;
      expect(again.cards).toMatchObject([{ version: 2 }]);
      expect((await mai("GET", `/v1/me/report-cards/${v1}`)).statusCode).toBe(404);
      const staffCard = json<ReportCard>(
        await admin("GET", `/v1/school/report-periods/${rp2}/cards/${RC}`),
      );
      expect(staffCard.versions?.map((v) => [v.version, v.reason])).toEqual([
        [2, "Criterion A corrected"],
        [1, null],
      ]);

      // RC-3a: the class's ATL of a period, and the period's letter
      const rp3 = json<{ id: string }>(
        await admin("POST", "/v1/school/report-periods", {
          yearId: yr,
          termId,
          label: "Quarter 3",
          kind: "interim",
          seq: 3,
          sections: { homeroom: false, finalGrade: false, attendance: true, atl: true },
        }),
      ).id;
      const atlOf = async () =>
        json<ClassAtl>(await admin("GET", `/v1/classes/${A2E}/report-atl?period=${rp3}`));
      expect(await atlOf()).toMatchObject({ periodId: rp3, skills: [], released: false });
      const atlPost = (body: object) => admin("POST", `/v1/classes/${A2E}/report-atl`, body);
      expect(
        (await atlPost({ periodId: rp3, skills: ["communication", "bogus"], levels: [] }))
          .statusCode,
      ).toBe(400);
      expect(
        json<{ reason: string }>(
          await atlPost({
            periodId: rp3,
            skills: ["communication"],
            levels: [{ learnerId: RC, skill: "transfer", level: "expert" }],
          }),
        ).reason,
      ).toBe("skill_not_chosen");
      expect(
        (
          await atlPost({
            periodId: rp3,
            skills: ["communication", "critical-thinking"],
            levels: [{ learnerId: RC, skill: "communication", level: "practitioner" }],
          })
        ).statusCode,
      ).toBe(200);
      expect((await atlOf()).learners.find((l) => l.id === RC)?.levels).toEqual({
        communication: "practitioner",
      });
      const a2eName = (await rowOf(rp3, RC)).issues;
      expect(a2eName.map((i) => i.code)).not.toContain("atl_missing");
      expect((await rowOf(rp3, linh)).issues).toContainEqual(
        expect.objectContaining({ code: "atl_missing" }),
      );
      expect(
        json<ReportCard>(
          await admin("GET", `/v1/school/report-periods/${rp3}/cards/${RC}`),
        ).subjects.find((x) => x.classId === A2E)?.atl,
      ).toEqual([
        { skill: "communication", level: "practitioner" },
        { skill: "critical-thinking", level: null },
      ]);
      // a chosen skill dropped takes its levels with it
      await atlPost({ periodId: rp3, skills: ["critical-thinking"], levels: [] });
      expect((await atlOf()).learners.find((l) => l.id === RC)?.levels).toEqual({});
      // the letter: the programme's coordinator writes it; it is part of the card
      const letter = {
        en: "Dear families,",
        vi: "Kính gửi Quý phụ huynh,",
        signers: [{ name: "A. Principal", title: "Principal" }],
      };
      expect(
        (await ben("POST", `/v1/school/report-periods/${rp3}/letter`, letter)).statusCode,
      ).toBe(403);
      expect(
        (await admin("POST", `/v1/school/report-periods/${rp3}/letter`, letter)).statusCode,
      ).toBe(200);
      expect(
        json<ReportCard>(await admin("GET", `/v1/school/report-periods/${rp3}/cards/${RC}`)).period
          .letter,
      ).toEqual(letter);

      // RC-3b: the MYP interdisciplinary unit (IDU) on the card
      // (the test school's year is GDPT: it plays an MYP, then a DP year here)
      const asPreset = (preset: string) =>
        su.query(
          "update k12_programme set preset = $1 where id = (select programme_id from k12_year where id = $2)",
          [preset, yr],
        );
      await asPreset("ib_myp");
      const rp4 = json<{ id: string }>(
        await admin("POST", "/v1/school/report-periods", {
          yearId: yr,
          termId,
          label: "End of year",
          kind: "final",
          seq: 4,
          sections: { homeroom: false, finalGrade: false, attendance: true, idu: true },
        }),
      ).id;
      expect((await rowOf(rp4, RC)).issues).toContainEqual({ code: "core_missing", kind: "idu" });
      const core = (who: typeof admin, body: object) =>
        who("POST", `/v1/school/report-periods/${rp4}/core`, body);
      const idu = {
        kind: "idu",
        learnerId: RC,
        title: "Water for all",
        levels: { A: 5, B: 6 },
        comment: "Linked science and geography well",
      };
      expect((await core(ben, idu)).statusCode).toBe(403);
      expect((await core(admin, { ...idu, levels: { A: 9 } })).statusCode).toBe(400);
      expect((await core(admin, idu)).statusCode).toBe(200);
      const c4 = json<ReportCard>(
        await admin("GET", `/v1/school/report-periods/${rp4}/cards/${RC}`),
      );
      expect(c4.core?.idu).toEqual({
        title: "Water for all",
        levels: { A: 5, B: 6 },
        comment: "Linked science and geography well",
      });
      expect(c4.canCore).toBe(true);
      expect((await rowOf(rp4, RC)).issues.map((i) => i.code)).not.toContain("core_missing");
      // the DP Core belongs to DP years only
      expect(
        json<{ reason: string }>(
          await core(admin, { kind: "tok", learnerId: RC, grade: "B", comment: null }),
        ).reason,
      ).toBe("not_this_programme");
      // an empty IDU is removed
      expect(
        (await core(admin, { kind: "idu", learnerId: RC, title: null, levels: {}, comment: null }))
          .statusCode,
      ).toBe(200);
      expect((await rowOf(rp4, RC)).issues).toContainEqual({ code: "core_missing", kind: "idu" });
      // a DP year: TOK, the extended essay and CAS
      await asPreset("ib_dp");
      const rp5 = json<{ id: string }>(
        await admin("POST", "/v1/school/report-periods", {
          yearId: yr,
          termId,
          label: "Semester 3",
          kind: "term",
          seq: 5,
        }),
      ).id;
      expect((await rowOf(rp5, RC)).issues.filter((i) => i.code === "core_missing")).toEqual([
        { code: "core_missing", kind: "tok" },
        { code: "core_missing", kind: "ee" },
        { code: "core_missing", kind: "cas" },
      ]);
      const dp = (body: object) =>
        admin("POST", `/v1/school/report-periods/${rp5}/core`, { learnerId: RC, ...body });
      expect((await dp({ kind: "tok", grade: "B", comment: null })).statusCode).toBe(200);
      expect(
        (await dp({ kind: "ee", title: "Mangroves", status: "on_track", comment: "Draft in" }))
          .statusCode,
      ).toBe(200);
      expect(
        (
          await dp({
            kind: "cas",
            status: "on_track",
            achieved: 4,
            planned: 7,
            experiences: "Choir",
            comment: null,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await dp({
            kind: "cas",
            status: "on_track",
            achieved: 8,
            planned: 7,
            experiences: null,
            comment: null,
          })
        ).statusCode,
      ).toBe(400);
      const c5 = json<ReportCard>(
        await admin("GET", `/v1/school/report-periods/${rp5}/cards/${RC}`),
      );
      expect(c5.core).toEqual({
        tok: { grade: "B", comment: null },
        ee: { title: "Mangroves", status: "on_track", comment: "Draft in" },
        cas: { status: "on_track", achieved: 4, planned: 7, experiences: "Choir", comment: null },
      });
      expect((await rowOf(rp5, RC)).issues.map((i) => i.code)).not.toContain("core_missing");
      // a PYP year: the period's units of inquiry come from the unit plans
      await asPreset("ib_pyp");
      const rp6 = json<{ id: string }>(
        await admin("POST", "/v1/school/report-periods", {
          yearId: yr,
          termId,
          label: "Quarter 1",
          kind: "interim",
          seq: 6,
        }),
      ).id;
      expect(
        json<ReportPeriodsView>(
          await admin("GET", `/v1/school/report-periods?year=${yr}`),
        ).periods.find((p) => p.id === rp6)?.sections.uoi,
      ).toBe(true);
      expect((await rowOf(rp6, RC)).issues).toContainEqual({ code: "units_missing" });
      const planned = (
        await su.query(
          "select u.id from k12_unit u join k12_class_course c on c.course_ref = u.course_ref where c.class_id = $1",
          [A2E],
        )
      ).rows.map((r) => r.id as string);
      expect(planned.length).toBeGreaterThan(0);
      await su.query(
        `update k12_unit set answers = answers || '{"central_idea": "Water connects communities", "theme": ["Sharing the planet"]}'::jsonb where id = any($1::uuid[])`,
        [planned],
      );
      const c6 = json<ReportCard>(
        await admin("GET", `/v1/school/report-periods/${rp6}/cards/${RC}`),
      );
      expect(c6.units).toMatchObject([
        {
          title: "Essays",
          centralIdea: "Water connects communities",
          theme: ["Sharing the planet"],
        },
      ]);
      expect(c6.issues.map((i) => i.code)).not.toContain("units_missing");
      await asPreset("gdpt_lower");

      // K12-4a: the contact book — the school and the family write to each other about a learner
      const benT = (
        await su.query("select id from teacher where principal_id = 'iios-principal-teacher-2'")
      ).rows[0].id as string;
      const note = json<{ id: string }>(
        await ben("POST", `/v1/contact-book/${RC}/entries`, { body: "Please bring the lab book" }),
      ).id;
      expect((await tara("GET", `/v1/contact-book/${RC}`)).statusCode).toBe(404);
      expect((await (await as(LINH_P))("GET", "/v1/contact-book")).statusCode).toBe(404);
      const inboxM = json<ContactInbox>(await mai("GET", "/v1/contact-book"));
      expect(inboxM.learners.find((l) => l.id === RC)).toMatchObject({ unread: 1 });
      let bookM = json<ContactBookView>(await mai("GET", `/v1/contact-book/${RC}`));
      expect(bookM.family).toBe(true);
      expect(bookM.threads[0]!.entry).toMatchObject({
        id: note,
        seen: false,
        unread: true,
        authorRole: "teacher",
      });
      expect(bookM.teachers.map((t) => t.id)).toContain(benT);
      expect((await mai("POST", `/v1/contact-book/${RC}/seen`, {})).statusCode).toBe(200);
      expect(
        json<ContactBookView>(await ben("GET", `/v1/contact-book/${RC}`)).threads[0]!.entry.seen,
      ).toBe(true);
      const reply = json<{ id: string }>(
        await mai("POST", `/v1/contact-book/${RC}/entries`, {
          body: "Will do, thank you",
          parentId: note,
        }),
      ).id;
      expect(
        json<ContactInbox>(await ben("GET", "/v1/contact-book")).learners.find((l) => l.id === RC)
          ?.unread,
      ).toBe(1);
      expect((await mai("POST", `/v1/contact-book/entries/${note}/hide`, {})).statusCode).toBe(403);
      expect((await mai("POST", `/v1/contact-book/entries/${reply}/hide`, {})).statusCode).toBe(
        200,
      );
      // a meeting the guardian asks of the learner's teacher
      const later = new Date(NOW + 3 * 86_400_000).toISOString();
      expect(
        json<{ reason: string }>(
          await mai("POST", `/v1/contact-book/${RC}/meetings`, {
            teacherId: benT,
            topic: "Progress",
            options: [new Date(NOW - 1000).toISOString()],
          }),
        ).reason,
      ).toBe("option_in_past");
      expect(
        json<{ reason: string }>(
          await mai("POST", `/v1/contact-book/${RC}/meetings`, {
            teacherId: "t-nobody",
            topic: "Progress",
            options: [later],
          }),
        ).reason,
      ).toBe("not_a_teacher_of_learner");
      const meet = json<{ id: string }>(
        await mai("POST", `/v1/contact-book/${RC}/meetings`, {
          teacherId: benT,
          topic: "Progress",
          options: [later],
        }),
      ).id;
      expect(
        (await mai("POST", `/v1/contact-book/meetings/${meet}`, { action: "confirm", option: 0 }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await ben("POST", `/v1/contact-book/meetings/${meet}`, {
            action: "confirm",
            option: 0,
            place: "Room 2",
          })
        ).statusCode,
      ).toBe(200);
      expect(
        json<ContactBookView>(await mai("GET", `/v1/contact-book/${RC}`)).meetings[0],
      ).toMatchObject({
        state: "confirmed",
        at: later,
        place: "Room 2",
        mine: true,
        canDecide: false,
      });
      // the homeroom teacher's daily notes, on one screen
      const hr = randomUUID();
      await su.query(
        "insert into k12_homeroom (org_id, id, year_id, grade_id, name, teacher_id) values ($1, $2, $3, $4, 'CB-HR', $5)",
        [NOVA, hr, yr, gradeId, benT],
      );
      await su.query(
        "insert into k12_homeroom_member (org_id, year_id, learner_id, homeroom_id) values ($1, $2, $3, $4)",
        [NOVA, yr, RC, hr],
      );
      expect(
        json<ContactInbox>(await ben("GET", "/v1/contact-book")).homerooms.map((h) => h.id),
      ).toContain(hr);
      expect(
        json<{ reason: string }>(
          await ben("POST", "/v1/contact-book/daily", {
            homeroomId: hr,
            date: "2099-01-01",
            notes: [],
          }),
        ).reason,
      ).toBe("future_date");
      expect(
        json<{ saved: number }>(
          await ben("POST", "/v1/contact-book/daily", {
            homeroomId: hr,
            date: "2026-12-23",
            notes: [{ learnerId: RC, body: "Good day" }],
          }),
        ).saved,
      ).toBe(1);
      expect(
        json<ContactDailyView>(
          await ben("GET", `/v1/contact-book/daily?homeroom=${hr}&date=2026-12-23`),
        ).learners,
      ).toEqual([{ id: RC, name: "Rc Two Tester", note: "Good day", seen: false }]);
      expect((await tara("GET", `/v1/contact-book/daily?homeroom=${hr}`)).statusCode).toBe(404);
      bookM = json<ContactBookView>(await mai("GET", `/v1/contact-book/${RC}`));
      expect(bookM.threads.find((x) => x.entry.kind === "daily")!.entry).toMatchObject({
        onDate: "2026-12-23",
        body: "Good day",
      });
      expect(bookM.threads.find((x) => x.entry.id === note)!.replies).toEqual([]); // the reply was hidden

      // K12-4b: conduct — behaviour records (shared with the family on choice), GDPT ratings
      const rec = (body: object) => ben("POST", `/v1/conduct/learners/${RC}/records`, body);
      expect(
        json<{ reason: string }>(
          await rec({
            kind: "positive",
            category: "Nope",
            onDate: "2026-12-22",
            body: "x",
            shared: true,
          }),
        ).reason,
      ).toBe("unknown_category");
      const pos = json<{ id: string }>(
        await rec({
          kind: "positive",
          category: "Kindness",
          onDate: "2026-12-22",
          body: "Helped a classmate",
          shared: true,
        }),
      ).id;
      const con = json<{ id: string }>(
        await rec({
          kind: "concern",
          category: "Punctuality",
          onDate: "2026-12-22",
          body: "Late three times",
          shared: false,
        }),
      ).id;
      expect(
        (
          await rec({
            kind: "profile",
            category: "Caring",
            onDate: "2026-12-21",
            body: "Looked after the class plant",
            shared: true,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await mai("POST", `/v1/conduct/learners/${RC}/records`, {
            kind: "positive",
            category: "Kindness",
            onDate: "2026-12-22",
            body: "x",
            shared: true,
          })
        ).statusCode,
      ).toBe(404);
      const fam = json<LearnerConductView>(await mai("GET", `/v1/conduct/learners/${RC}`));
      expect(fam.family).toBe(true);
      expect(fam.records.map((r) => r.id)).not.toContain(con);
      expect(fam.records.map((r) => r.category).sort()).toEqual(["Caring", "Kindness"]);
      expect((await tara("GET", `/v1/conduct/learners/${RC}`)).statusCode).toBe(404);
      const ov = json<ConductOverview>(await ben("GET", "/v1/conduct"));
      expect(ov.records[0]).toMatchObject({ id: con, state: "open" });
      expect(ov.homerooms).toContainEqual({ id: hr, name: "CB-HR", gdpt: true });
      expect(
        (await ben("POST", `/v1/conduct/records/${pos}`, { action: "resolve" })).statusCode,
      ).toBe(422);
      expect(
        (
          await ben("POST", `/v1/conduct/records/${con}`, {
            action: "resolve",
            followUp: "Talked with the family",
          })
        ).statusCode,
      ).toBe(200);
      expect(
        json<ConductOverview>(await ben("GET", "/v1/conduct")).records.find((r) => r.id === con),
      ).toMatchObject({
        state: "resolved",
        followUp: "Talked with the family",
      });
      // GDPT ratings: the homeroom teacher rates the homeroom for a term and for the year
      const rv = json<ConductRatingsView>(
        await ben("GET", `/v1/conduct/ratings?homeroom=${hr}&term=${termId}`),
      );
      expect(rv).toMatchObject({ gdpt: true, term: termId, learners: [{ id: RC, rating: null }] });
      expect(
        (
          await ben("POST", "/v1/conduct/ratings", {
            homeroomId: hr,
            term: termId,
            rows: [{ learnerId: RC, rating: "tot", comment: "Polite" }],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await ben("POST", "/v1/conduct/ratings", {
            homeroomId: hr,
            term: null,
            rows: [{ learnerId: RC, rating: "kha" }],
          })
        ).statusCode,
      ).toBe(200);
      // saving again replaces
      await ben("POST", "/v1/conduct/ratings", {
        homeroomId: hr,
        term: termId,
        rows: [{ learnerId: RC, rating: "tot", comment: "Very polite" }],
      });
      expect(
        (await tara("POST", "/v1/conduct/ratings", { homeroomId: hr, term: null, rows: [] }))
          .statusCode,
      ).toBe(403);
      expect(
        json<LearnerConductView>(await mai("GET", `/v1/conduct/learners/${RC}`)).ratings,
      ).toEqual([
        expect.objectContaining({ term: termId, rating: "tot", comment: "Very polite" }),
        expect.objectContaining({ term: null, rating: "kha" }),
      ]);

      // K12-4c: titles (suggested by the rule, nominated, approved by another), achievements, houses
      const progId = (await su.query("select programme_id from k12_year where id = $1", [yr]))
        .rows[0].programme_id as string;
      const ttl = {
        programmeId: progId,
        name: "Excellent conduct",
        scope: "term",
        minAverage: null,
        minEach: null,
        minConduct: "tot",
        description: "",
        active: true,
      };
      expect((await ben("POST", "/v1/awards/types", ttl)).statusCode).toBe(403);
      const typeId = json<{ id: string }>(await admin("POST", "/v1/awards/types", ttl)).id;
      const sug = json<AwardSuggestion[]>(
        await admin("GET", `/v1/awards/suggest?type=${typeId}&term=${termId}`),
      );
      expect(sug.find((x) => x.learnerId === RC)).toMatchObject({ conduct: "tot" });
      const nom = { typeId, yearId: yr, termId, learnerIds: [RC] };
      expect(
        json<{ nominated: number }>(await ben("POST", "/v1/awards/nominate", nom)).nominated,
      ).toBe(1);
      expect(
        json<{ held: { reason: string }[] }>(await ben("POST", "/v1/awards/nominate", nom)).held,
      ).toEqual([{ learnerId: RC, reason: "already" }]);
      expect(
        json<{ reason: string }>(await ben("POST", "/v1/awards/nominate", { ...nom, termId: null }))
          .reason,
      ).toBe("scope_mismatch");
      const aw = json<AwardsOverview>(await admin("GET", "/v1/awards")).awards.find(
        (a) => a.learnerId === RC,
      )!;
      expect(aw).toMatchObject({ state: "nominated", canDecide: true });
      expect(
        json<{ reason: string }>(await ben("POST", `/v1/awards/${aw.id}`, { action: "approve" }))
          .reason,
      ).toBe("own_nomination");
      expect((await admin("POST", `/v1/awards/${aw.id}`, { action: "approve" })).statusCode).toBe(
        200,
      );
      expect(
        json<LearnerAwardsView>(await mai("GET", `/v1/awards/learners/${RC}`)).awards,
      ).toMatchObject([{ typeName: "Excellent conduct", state: "approved" }]);
      // achievements, shared with the family on choice
      const ach = json<{ id: string }>(
        await ben("POST", `/v1/awards/learners/${RC}/achievements`, {
          title: "Maths Olympiad, silver",
          level: "city",
          onDate: "2026-12-20",
          shared: false,
        }),
      ).id;
      expect(
        json<LearnerAwardsView>(await mai("GET", `/v1/awards/learners/${RC}`)).achievements,
      ).toEqual([]);
      expect(
        (await ben("POST", `/v1/awards/achievements/${ach}`, { action: "share" })).statusCode,
      ).toBe(200);
      expect(
        json<LearnerAwardsView>(await mai("GET", `/v1/awards/learners/${RC}`)).achievements,
      ).toMatchObject([{ title: "Maths Olympiad, silver", level: "city" }]);
      // houses: set by the manager / administrators; points by the learner's teachers
      expect(
        (await ben("POST", "/v1/awards/houses", { name: "Red", color: "#cc0000", active: true }))
          .statusCode,
      ).toBe(403);
      const red = json<{ id: string }>(
        await admin("POST", "/v1/awards/houses", { name: "Red", color: "#cc0000", active: true }),
      ).id;
      expect(
        json<{ reason: string }>(
          await ben("POST", `/v1/awards/learners/${RC}/points`, {
            points: 5,
            reason: "Helped tidy",
          }),
        ).reason,
      ).toBe("no_house");
      expect(
        (await admin("POST", "/v1/awards/houses/members", { houseId: red, learnerIds: [RC] }))
          .statusCode,
      ).toBe(200);
      expect(
        (
          await ben("POST", `/v1/awards/learners/${RC}/points`, {
            points: 5,
            reason: "Helped tidy",
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await ben("POST", `/v1/awards/learners/${RC}/points`, { points: 50, reason: "x" }))
          .statusCode,
      ).toBe(400);
      expect(json<AwardsOverview>(await ben("GET", "/v1/awards")).houses).toMatchObject([
        { name: "Red", points: 5, members: 1 },
      ]);
      expect(json<LearnerAwardsView>(await mai("GET", `/v1/awards/learners/${RC}`))).toMatchObject({
        house: { name: "Red" },
        points: { total: 5 },
      });
      expect((await mai("GET", "/v1/awards")).statusCode).toBe(404);

      // K12-4d: school fees — items and discounts approved by another, extras by sign-up, invoices
      const item = (b: object) => ({
        yearId: yr,
        gradeIds: [],
        period: "Học kỳ 1",
        dueDate: "2027-01-10",
        optional: false,
        ...b,
      });
      const tu = json<{ id: string }>(
        await sam(
          "POST",
          "/v1/school-fees/items",
          item({ category: "tuition", name: "Học phí HK1", amountVnd: 20_000_000 }),
        ),
      ).id;
      const bus = json<{ id: string }>(
        await sam(
          "POST",
          "/v1/school-fees/items",
          item({ category: "bus", name: "Xe đưa đón HK1", amountVnd: 1_000_000, optional: true }),
        ),
      ).id;
      expect(
        json<{ reason: string }>(await sam("POST", `/v1/school-fees/items/${tu}/approve`, {}))
          .reason,
      ).toBe("not_org_admin");
      const meal = json<{ id: string }>(
        await admin(
          "POST",
          "/v1/school-fees/items",
          item({ category: "meal", name: "Ăn trưa", amountVnd: 2_000_000, optional: true }),
        ),
      ).id;
      expect(
        json<{ reason: string }>(await admin("POST", `/v1/school-fees/items/${meal}/approve`, {}))
          .reason,
      ).toBe("own_proposal");
      for (const x of [tu, bus])
        expect((await admin("POST", `/v1/school-fees/items/${x}/approve`, {})).statusCode).toBe(
          200,
        );
      const disc = json<{ id: string }>(
        await sam("POST", "/v1/school-fees/discounts", {
          yearId: yr,
          learnerId: RC,
          kind: "percent",
          value: 10,
          appliesTo: "tuition",
          reason: "sibling",
        }),
      ).id;
      expect(
        (await admin("POST", `/v1/school-fees/discounts/${disc}/approve`, {})).statusCode,
      ).toBe(200);
      expect(
        (await sam("POST", "/v1/school-fees/optins", { itemId: bus, learnerIds: [RC], on: true }))
          .statusCode,
      ).toBe(200);
      expect(
        json<{ reason: string }>(
          await sam("POST", "/v1/school-fees/optins", { itemId: tu, learnerIds: [RC], on: true }),
        ).reason,
      ).toBe("not_optional");
      const fv = json<SchoolFeesView>(await sam("GET", `/v1/school-fees?year=${yr}`));
      expect(fv.periods).toEqual(["Học kỳ 1"]);
      expect(fv.items.find((x) => x.id === bus)).toMatchObject({ status: "approved", signedUp: 1 });
      const dry = json<SchoolFeeGenerate>(
        await sam("POST", "/v1/school-fees/generate", {
          yearId: yr,
          period: "Học kỳ 1",
          dryRun: true,
        }),
      );
      expect(dry.invoices.find((x) => x.learnerId === RC)).toMatchObject({
        totalVnd: 19_000_000,
        lines: [
          { itemId: tu, amountVnd: 20_000_000, discountVnd: 2_000_000 },
          { itemId: bus, amountVnd: 1_000_000, discountVnd: 0 },
        ],
      });
      const gen = json<SchoolFeeGenerate>(
        await sam("POST", "/v1/school-fees/generate", {
          yearId: yr,
          period: "Học kỳ 1",
          dryRun: false,
        }),
      );
      expect(gen.created.length).toBe(gen.invoices.length);
      const rcInv = json<Invoice[]>(await sam("GET", "/v1/billing/invoices")).find(
        (v) => v.billTo.kind === "learner" && v.billTo.learnerId === RC,
      )!;
      expect(rcInv).toMatchObject({
        totalVnd: 19_000_000,
        dueDate: "2027-01-10",
        status: "issued",
      });
      expect(rcInv.lines.map((l) => l.feeLineId).sort()).toEqual(
        [`K12:${tu}`, `K12:${bus}`].sort(),
      );
      expect(
        json<SchoolFeeGenerate>(
          await sam("POST", "/v1/school-fees/generate", {
            yearId: yr,
            period: "Học kỳ 1",
            dryRun: true,
          }),
        ).held,
      ).toContainEqual({ learnerId: RC, name: "Rc Two Tester", reason: "already_invoiced" });
      expect(
        json<MyBilling>(await mai("GET", "/v1/me/billing")).invoices.map((v) => v.id),
      ).toContain(rcInv.id);

      // K12-4e: a fee schedule from Excel — exists / duplicate / invalid kept out; approve the rest at once
      const lunch = {
        category: "meal",
        name: "Ăn trưa HK2",
        amountVnd: 3_000_000,
        period: "Học kỳ 2",
        dueDate: "2027-02-10",
        optional: true,
        gradeIds: [gradeId],
      };
      const rowsIn = [
        {
          category: "tuition",
          name: "học phí hk1",
          amountVnd: 20_000_000,
          period: "Học kỳ 1",
          dueDate: "2027-01-10",
          optional: false,
          gradeIds: [],
        },
        lunch,
        lunch,
        { ...lunch, name: "Xe HK2", gradeIds: ["00000000-0000-4000-8000-000000000000"] },
      ];
      const dryImp = json<SchoolFeeImportResult>(
        await sam("POST", "/v1/school-fees/import", { yearId: yr, items: rowsIn, dryRun: true }),
      );
      expect(dryImp.rows.map((r) => r.status)).toEqual(["exists", "new", "duplicate", "invalid"]);
      expect(dryImp.created).toBe(0);
      expect(
        json<SchoolFeeImportResult>(
          await sam("POST", "/v1/school-fees/import", { yearId: yr, items: rowsIn, dryRun: false }),
        ).created,
      ).toBe(1);
      expect(
        json<{ reason: string }>(
          await sam("POST", "/v1/school-fees/approve-pending", { yearId: yr }),
        ).reason,
      ).toBe("not_org_admin");
      expect(
        json<{ approved: number }>(
          await admin("POST", "/v1/school-fees/approve-pending", { yearId: yr }),
        ).approved,
      ).toBe(1);
      const feesAfter = json<SchoolFeesView>(await sam("GET", `/v1/school-fees?year=${yr}`)).items;
      expect(feesAfter.find((i) => i.name === "Ăn trưa HK2")).toMatchObject({
        status: "approved",
        gradeIds: [gradeId],
      });
      expect(feesAfter.find((i) => i.id === meal)?.status).toBe("pending");

      // HB-1: the GDPT gradebook — ĐĐGtx / giữa kỳ / cuối kỳ, ĐTBmhk, ĐTBmcn, final and reopen
      const gm = async (c: Call, term = "") =>
        json<Extract<GdptClassMarks, { gdpt: true }>>(
          await c("GET", `/v1/classes/${A2E}/gdpt-marks${term ? `?term=${term}` : ""}`),
        );
      let gv = await gm(ben);
      expect(gv).toMatchObject({ gdpt: true, assess: "score", txCount: 2 });
      expect(gv.semesters.map((x) => x.label)).toEqual(["Học kỳ 1", "Học kỳ 2"]);
      expect(gv.semester?.label).toBe("Học kỳ 1");
      const [hk1, hk2] = gv.semesters.map((x) => x.id) as [string, string];
      const putMarks = (c: Call, term: string, row: object, extra: object = {}) =>
        c("POST", `/v1/classes/${A2E}/gdpt-marks`, {
          term,
          rows: [{ learnerId: linh, ...row }],
          ...extra,
        });
      expect(
        json<{ reason: string }>(await putMarks(ben, hk1, { tx: ["8", "11"], gk: "7", ck: "9" }))
          .reason,
      ).toBe("score_0_10");
      expect((await putMarks(tara, hk1, { tx: ["8"], gk: null, ck: null })).statusCode).toBe(403);
      expect(
        (await putMarks(ben, hk1, { tx: ["8", "7"], gk: "7,5", ck: "9" }, { finalise: true }))
          .statusCode,
      ).toBe(200);
      gv = await gm(ben, hk1);
      // (8 + 7 + 2·7.5 + 3·9) / 7 = 57 / 7 = 8.14 → 8.1
      expect(gv.rows.find((r) => r.learnerId === linh)).toMatchObject({
        tx: ["8", "7"],
        gk: "7.5",
        avg: 8.1,
        state: "final",
        year: null,
      });
      expect(
        json<{ reason: string }>(await putMarks(ben, hk1, { tx: ["9", "7"], gk: "7.5", ck: "9" }))
          .reason,
      ).toBe("final");
      expect(
        (await putMarks(ben, hk1, { tx: ["9", "7"], gk: "7.5", ck: "9" }, { reopen: [linh] }))
          .statusCode,
      ).toBe(200);
      expect((await putMarks(ben, hk2, { tx: ["9", "9"], gk: "9", ck: "9" })).statusCode).toBe(200);
      // HK I (9 + 7 + 15 + 27) / 7 = 8.3; year (8.3 + 2·9) / 3 = 8.77 → 8.8
      expect((await gm(ben, hk2)).rows.find((r) => r.learnerId === linh)).toMatchObject({
        avg: 9,
        year: { assess: "score", avg: 8.8 },
      });
      // how the subject is assessed: the coordinator (here the administrator), never with marks in the other mode
      expect(
        (await ben("POST", `/v1/classes/${A2E}/gdpt-mode`, { assess: "score", txCount: 3 }))
          .statusCode,
      ).toBe(403);
      expect(
        json<{ reason: string }>(
          await admin("POST", `/v1/classes/${A2E}/gdpt-mode`, { assess: "comment", txCount: 2 }),
        ).reason,
      ).toBe("has_marks");
      expect(
        (await admin("POST", `/v1/classes/${A2E}/gdpt-mode`, { assess: "score", txCount: 3 }))
          .statusCode,
      ).toBe(200);
      expect((await gm(ben, hk2)).rows.find((r) => r.learnerId === linh)).toMatchObject({
        avg: null,
        year: null,
      });
      await asPreset("ib_myp");
      expect(json<GdptClassMarks>(await ben("GET", `/v1/classes/${A2E}/gdpt-marks`))).toEqual({
        gdpt: false,
      });
      await asPreset("gdpt_lower");

      // HB-2: the học bạ — assembled from the GDPT gradebook, conduct and attendance; the principal releases
      expect(
        (await admin("POST", `/v1/classes/${A2E}/gdpt-mode`, { assess: "score", txCount: 2 }))
          .statusCode,
      ).toBe(200);
      const hbv = async (c: Call) =>
        json<HocBaView>(await c("GET", `/v1/school/hoc-ba?year=${yr}&homeroom=${hr}`));
      const hbRow = async (c: Call) => (await hbv(c)).rows.find((r) => r.learnerId === RC)!;
      let hb = await hbRow(admin);
      expect(hb.state).toBe("draft");
      expect(hb.card.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "marks_missing", term: "hk1" }),
          { code: "conduct_missing", term: "hk2" },
          { code: "comment_missing" },
        ]),
      );
      expect(await hbv(ben)).toMatchObject({ homeroomId: hr, canComment: true, canRelease: false });
      expect((await hbv(tara)).homerooms.map((h) => h.id)).not.toContain(hr);
      expect(
        (
          await tara("POST", "/v1/school/hoc-ba/comment", {
            yearId: yr,
            learnerId: RC,
            comment: "x",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await ben("POST", "/v1/school/hoc-ba/comment", {
            yearId: yr,
            learnerId: RC,
            comment: "Chăm ngoan, tiến bộ.",
          })
        ).statusCode,
      ).toBe(200);
      const rcMarks = (term: string, row: object) =>
        ben("POST", `/v1/classes/${A2E}/gdpt-marks`, {
          term,
          rows: [{ learnerId: RC, ...row }],
          finalise: true,
        });
      expect((await rcMarks(hk1, { tx: ["8", "9"], gk: "8", ck: "9" })).statusCode).toBe(200);
      expect((await rcMarks(hk2, { tx: ["9", "9"], gk: "9", ck: "9" })).statusCode).toBe(200);
      expect(
        (
          await ben("POST", "/v1/conduct/ratings", {
            homeroomId: hr,
            term: hk2,
            rows: [{ learnerId: RC, rating: "tot" }],
          })
        ).statusCode,
      ).toBe(200);
      await ben("POST", "/v1/conduct/ratings", {
        homeroomId: hr,
        term: hk1,
        rows: [{ learnerId: RC, rating: "tot" }],
      });
      hb = await hbRow(admin);
      expect(hb.card.issues).toEqual([]);
      // HK I (17 + 16 + 27) / 7 = 8.6; year (8.6 + 2·9) / 3 = 8.9; one scored subject ≥ 8: Tốt; conduct for the year Khá
      expect(hb.card.subjects).toEqual([
        expect.objectContaining({
          hk1: { assess: "score", avg: 8.6 },
          year: { assess: "score", avg: 8.9 },
        }),
      ]);
      expect(hb.card).toMatchObject({
        conduct: { hk1: "tot", hk2: "tot", year: "kha" },
        learning: { hk1: "tot", hk2: "tot", year: "tot" },
        title: null,
        outcome: "len_lop",
        comment: "Chăm ngoan, tiến bộ.",
        homeroom: "CB-HR",
      });
      const release = (c: Call, extra: object = {}) =>
        c("POST", "/v1/school/hoc-ba/release", { yearId: yr, learnerIds: [RC], ...extra });
      expect(json<{ reason: string }>(await release(ben)).reason).toBe("not_principal");
      expect(json<{ released: number }>(await release(admin)).released).toBe(1);
      expect(await hbRow(admin)).toMatchObject({ state: "released", version: 1 });
      const myHb = json<MyHocBa>(await mai("GET", "/v1/me/hoc-ba")).learners.find(
        (l) => l.id === RC,
      )!;
      expect(myHb.cards).toHaveLength(1);
      expect(
        json<ReleasedHocBa>(await mai("GET", `/v1/me/hoc-ba/${myHb.cards[0]!.id}`)),
      ).toMatchObject({
        learning: { year: "tot" },
        released: { version: 1 },
      });
      // a change after release: released again, with a reason
      await ben("POST", "/v1/school/hoc-ba/comment", {
        yearId: yr,
        learnerId: RC,
        comment: "Chăm ngoan.",
      });
      expect((await hbRow(admin)).state).toBe("changed");
      expect(json<{ held: { reason: string }[] }>(await release(admin)).held).toEqual([
        { learnerId: RC, reason: "reason_required" },
      ]);
      expect(
        json<{ released: number }>(await release(admin, { reason: "Sửa nhận xét" })).released,
      ).toBe(1);
      expect(await hbRow(admin)).toMatchObject({ state: "released", version: 2 });
      await expect(su.query("update k12_hoc_ba_release set reason = 'xyz'")).rejects.toThrow(
        /not changed/,
      );

      // HB-3: a GDPT year without its own homerooms — learners grouped by their homeroom in
      // another current year (its form teacher is their GVCN), else by grade
      const mypProg = randomUUID();
      const mypYear = randomUUID();
      const mypGrade = randomUUID();
      const mypHr = randomUUID();
      const taraT = (await su.query("select id from teacher where principal_id = $1", [TARA_P]))
        .rows[0].id as string;
      await su.query(
        "insert into k12_programme (org_id, id, preset, name, created_by, created_at) values ($1, $2, 'ib_myp', 'HB3 MYP', 'test', now())",
        [NOVA, mypProg],
      );
      await su.query(
        "insert into k12_grade (org_id, id, programme_id, number, label) values ($1, $2, $3, 6, 'MYP 1')",
        [NOVA, mypGrade, mypProg],
      );
      await su.query(
        "insert into k12_year (org_id, id, programme_id, label, starts_on, ends_on, is_current, created_by, created_at) values ($1, $2, $3, '2026-2027', '2026-08-01', '2027-06-30', true, 'test', now())",
        [NOVA, mypYear, mypProg],
      );
      await su.query(
        "insert into k12_homeroom (org_id, id, year_id, grade_id, name, teacher_id) values ($1, $2, $3, $4, 'MYP-HR', $5)",
        [NOVA, mypHr, mypYear, mypGrade, taraT],
      );
      for (const [id, name] of [
        ["l-hb3-a", "Hb Three Alpha"],
        ["l-hb3-b", "Hb Three Beta"],
      ]) {
        await su.query("insert into learner (org_id, id, display_name) values ($1, $2, $3)", [
          NOVA,
          id,
          name,
        ]);
        await su.query(
          "insert into k12_enrolment (org_id, learner_id, year_id, grade_id, created_by, created_at) values ($1, $2, $3, $4, 'test', now())",
          [NOVA, id, yr, gradeId],
        );
      }
      await su.query(
        "insert into k12_enrolment (org_id, learner_id, year_id, grade_id, created_by, created_at) values ($1, 'l-hb3-a', $2, $3, 'test', now())",
        [NOVA, mypYear, mypGrade],
      );
      await su.query(
        "insert into k12_homeroom_member (org_id, year_id, learner_id, homeroom_id) values ($1, $2, 'l-hb3-a', $3)",
        [NOVA, mypYear, mypHr],
      );
      const borrowed = `b:${mypHr}:${yr}`;
      const byGrade = `g:${gradeId}:${yr}`;
      const adminGroups = (await hbv(admin)).homerooms.map((h) => h.id);
      expect(adminGroups).toEqual(expect.arrayContaining([hr, borrowed, byGrade]));
      const taraGroups = json<HocBaView>(
        await tara("GET", `/v1/school/hoc-ba?year=${yr}`),
      ).homerooms.map((h) => h.id);
      expect(taraGroups).toContain(borrowed);
      expect(taraGroups).not.toContain(byGrade);
      const tb = json<HocBaView>(
        await tara("GET", `/v1/school/hoc-ba?year=${yr}&homeroom=${borrowed}`),
      );
      expect(tb).toMatchObject({ canComment: true, canRelease: false });
      expect(tb.rows.map((r) => [r.learnerId, r.card.homeroom])).toEqual([["l-hb3-a", "MYP-HR"]]);
      expect(
        json<HocBaView>(
          await admin("GET", `/v1/school/hoc-ba?year=${yr}&homeroom=${byGrade}`),
        ).rows.map((r) => r.learnerId),
      ).toContain("l-hb3-b");
      // the form teacher rates conduct and writes the học bạ comment of the borrowed group
      expect(
        json<ConductRatingsView>(
          await tara(
            "GET",
            `/v1/conduct/ratings?homeroom=${encodeURIComponent(borrowed)}&term=${hk1}`,
          ),
        ).learners.map((l) => l.id),
      ).toEqual(["l-hb3-a"]);
      expect(
        (
          await tara("POST", "/v1/conduct/ratings", {
            homeroomId: borrowed,
            term: hk1,
            rows: [{ learnerId: "l-hb3-a", rating: "kha" }],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        json<{ reason: string }>(
          await tara("POST", "/v1/conduct/ratings", {
            homeroomId: borrowed,
            term: hk1,
            rows: [{ learnerId: "l-hb3-b", rating: "kha" }],
          }),
        ).reason,
      ).toBe("not_in_homeroom");
      expect(
        (await tara("POST", "/v1/conduct/ratings", { homeroomId: byGrade, term: hk1, rows: [] }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await tara("POST", "/v1/school/hoc-ba/comment", {
            yearId: yr,
            learnerId: "l-hb3-a",
            comment: "Ngoan.",
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await tara("POST", "/v1/school/hoc-ba/comment", {
            yearId: yr,
            learnerId: "l-hb3-b",
            comment: "x",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await admin("POST", "/v1/conduct/ratings", {
            homeroomId: byGrade,
            term: hk1,
            rows: [{ learnerId: "l-hb3-b", rating: "tot" }],
          })
        ).statusCode,
      ).toBe(200);

      // SP-1: the student profile — the school side (with OGC's own fields) and the family side
      const sp = (c: Call) => c("GET", `/v1/student-profile/${RC}`);
      const spa = json<StudentProfile>(await sp(admin));
      expect(spa).toMatchObject({
        side: "school",
        canEdit: true,
        learner: { id: RC, name: "Rc Two Tester", nickname: null, photo: false },
        homeroom: { name: "CB-HR" },
        ogc: { notes: null, support: null },
      });
      expect(spa.classes.map((c) => c.classId)).toContain(A2E);
      expect(spa.guardians.map((g) => g.id)).toEqual(["iios-principal-guardian-1"]);
      expect(spa.kpis.tasks.due).toBeGreaterThanOrEqual(spa.kpis.tasks.graded);
      expect(json<StudentProfile>(await sp(ben))).toMatchObject({ side: "school", canEdit: true });
      expect((await sp(tara)).statusCode).toBe(404);
      expect(
        (
          await ben("POST", `/v1/student-profile/${RC}`, {
            nickname: "Rc",
            notes: "Ngồi bàn đầu",
            support: "Dị ứng đậu phộng",
          })
        ).statusCode,
      ).toBe(200);
      const spf = json<StudentProfile>(await sp(mai));
      expect(spf).toMatchObject({
        side: "family",
        canEdit: false,
        ogc: null,
        learner: { nickname: "Rc", photo: false },
      });
      expect(spf.kpis.behaviour.concern).toBeLessThanOrEqual(
        json<StudentProfile>(await sp(admin)).kpis.behaviour.concern,
      );
      expect(
        (await mai("POST", `/v1/student-profile/${RC}`, { nickname: "x", notes: "", support: "" }))
          .statusCode,
      ).toBe(403);
      expect(json<StudentProfile>(await sp(admin)).ogc).toMatchObject({
        notes: "Ngồi bàn đầu",
        support: "Dị ứng đậu phộng",
      });
      expect((await mai("GET", "/v1/student-profile/l-hb3-a")).statusCode).toBe(404);

      // AI-1: Attendance Intelligence — warnings by the school's rules, scoped per reader
      const days: [string, string][] = [
        ...["01", "02", "03", "04", "07", "08", "09", "10", "11", "14"].map(
          (d) => [`2026-12-${d}`, "present"] as [string, string],
        ),
        ["2026-12-15", "late"],
        ["2026-12-16", "late"],
        ["2026-12-17", "late"],
        ["2026-12-18", "absent"],
        ["2026-12-21", "absent"],
        ["2026-11-26", "excused"],
        ["2026-11-27", "excused"],
        ["2026-11-30", "excused"],
      ];
      for (const [d, mark] of days)
        await su.query(
          "insert into k12_homeroom_attendance (org_id, homeroom_id, on_date, learner_id, mark, marked_by, marked_at) values ($1, $2, $3, $4, $5, 'test', now())",
          [NOVA, hr, d, RC, mark],
        );
      const intel = async (c: Call) =>
        json<AttendanceIntel>(await c("GET", "/v1/attendance/intel"));
      let ai = await intel(admin);
      let rc = ai.students.find((x) => x.learnerId === RC)!;
      // (10 + 3) / 18 = 72.2 %; late 3 in the term; absence days 2 + 3 = 5
      expect(rc).toMatchObject({
        rate: 72.2,
        recorded: 18,
        late: 3,
        lateWindow: 3,
        unexcused: 2,
        excused: 3,
        level: "intervention",
        homeroom: "CB-HR",
      });
      expect(rc.warnings.map((w) => w.code)).toEqual([
        "TARDY_STAGE3",
        "FREQUENT_ABSENCE",
        "LOW_ATTENDANCE",
      ]);
      expect(ai.centre.find((c) => c.code === "TARDY_STAGE3")?.students).toBeGreaterThanOrEqual(1);
      expect(ai.rules).toMatchObject({ tardyStage3: 3, canEdit: true, updatedBy: null });
      expect(ai.programmes.length).toBeGreaterThanOrEqual(1);
      expect(ai.grades.some((g) => g.students >= 1)).toBe(true);
      expect((await intel(ben)).students.map((x) => x.learnerId)).toEqual([RC]);
      expect((await intel(tara)).students.map((x) => x.learnerId)).not.toContain(RC);
      expect((await mai("GET", "/v1/attendance/intel")).statusCode).toBe(403);
      const rules = {
        tardyWindow: "term",
        tardyStage2: 4,
        tardyStage3: 5,
        unexcusedIntervention: 3,
        absenceMonitor: 6,
        rateConcern: 70,
      };
      expect((await ben("POST", "/v1/attendance/intel/rules", rules)).statusCode).toBe(403);
      expect(
        (await admin("POST", "/v1/attendance/intel/rules", { ...rules, tardyStage3: 4 }))
          .statusCode,
      ).toBe(400);
      expect((await admin("POST", "/v1/attendance/intel/rules", rules)).statusCode).toBe(200);
      ai = await intel(admin);
      rc = ai.students.find((x) => x.learnerId === RC)!;
      expect(rc).toMatchObject({ level: "normal", warnings: [] });
      expect(ai.rules).toMatchObject({ tardyStage3: 5, rateConcern: 70 });

      // SP-2b: the profile's attendance — homeroom days, the periods affected, the school's follow-up
      await su.query(
        "insert into k12_mb_class_attendance (org_id, class_id, on_date, period, label, learner_id, mark) values ($1, $2, '2026-12-18', 3, 'P3', $3, 'absent')",
        [NOVA, A2E, RC],
      );
      await su.query(
        "update k12_homeroom_attendance set note = 'Gia đình báo 9:00' where learner_id = $1 and on_date = '2026-12-18'",
        [RC],
      );
      const pa = json<StudentAttendance>(
        await admin("GET", `/v1/student-profile/${RC}/attendance`),
      );
      expect(pa.days).toMatchObject({
        recorded: 18,
        late: 3,
        unexcused: 2,
        excused: 3,
        rate: 72.2,
      });
      expect(pa.periods).toMatchObject({ recorded: 1, absent: 1 });
      expect(pa.byClass).toEqual([expect.objectContaining({ classId: A2E, absent: 1 })]);
      expect(pa.history.find((h) => h.date === "2026-12-18")).toMatchObject({
        homeroom: { mark: "absent", note: "Gia đình báo 9:00" },
        periods: [{ label: "P3", mark: "absent" }],
      });
      expect(pa.followUp).toMatchObject({ level: "normal", lateWindow: 3 });
      const pf = json<StudentAttendance>(await mai("GET", `/v1/student-profile/${RC}/attendance`));
      expect(pf.followUp).toBeNull();
      expect(pf.history.find((h) => h.date === "2026-12-18")?.homeroom?.note).toBeNull();
      expect((await tara("GET", `/v1/student-profile/${RC}/attendance`)).statusCode).toBe(404);
      expect(
        json<AttendanceIntel>(await admin("GET", "/v1/attendance/intel")).students.find(
          (x) => x.learnerId === RC,
        ),
      ).toMatchObject({ periodsAbsent: 1 });
      // SP-3: the profile's assignments — states from the result, the due date and the hand-in
      const spTask = async (title: string, due: string | null, dropbox: boolean) => {
        const tid = randomUUID();
        await su.query(
          `insert into k12_task (org_id, id, class_id, source, ext_id, title, kind, due_at, dropbox, fetched_at)
           values ($1, $2, $3, 'managebac', $4, $5, 'formative', $6, $7, now())`,
          [NOVA, tid, A2E, `sp3-${title}`, title, due, dropbox],
        );
        return tid;
      };
      const spResult = (tid: string, status: string, levels: unknown, mark: string | null) =>
        su.query(
          `insert into k12_result (org_id, id, task_id, learner_id, source, levels, mark, status, updated_at)
           values ($1, $2, $3, $4, 'managebac', $5, $6, $7, now())`,
          [NOVA, randomUUID(), tid, RC, JSON.stringify(levels), mark, status],
        );
      const tGraded = await spTask("SP3 graded", "2026-12-01T05:00:00Z", true);
      const tIn = await spTask("SP3 handed in", "2026-12-02T05:00:00Z", true);
      await spTask("SP3 past due", "2026-12-03T05:00:00Z", true);
      await spTask("SP3 paper", "2026-12-04T05:00:00Z", false);
      await spTask("SP3 later", "2027-06-01T05:00:00Z", true);
      await spResult(tGraded, "graded", [{ code: "A", score: 6 }], "5");
      await spResult(tIn, "submitted", [], null);
      try {
        const sa = json<StudentAssignments>(
          await admin("GET", `/v1/student-profile/${RC}/assignments`),
        );
        const st = (t: string) => sa.tasks.find((x) => x.title === t);
        expect(st("SP3 graded")).toMatchObject({ state: "graded", mark: "5" });
        expect(st("SP3 graded")!.levels).toEqual([{ code: "A", score: 6 }]);
        expect(st("SP3 handed in")?.state).toBe("handed_in");
        expect(st("SP3 past due")?.state).toBe("past_due");
        expect(st("SP3 paper")?.state).toBe("no_handin");
        expect(st("SP3 later")?.state).toBe("to_do");
        const cnt = (k: string) => sa.tasks.filter((x) => x.state === k).length;
        expect(sa.tiles).toMatchObject({
          graded: cnt("graded"),
          handedIn: cnt("handed_in"),
          pastDue: cnt("past_due"),
          noHandin: cnt("no_handin"),
          toDo: cnt("to_do"),
        });
        expect(sa.tiles.pastDue).toBeGreaterThanOrEqual(1);
        expect(sa.classes.reduce((a, c) => a + c.tasks, 0)).toBe(sa.tasks.length);
        // the family: the states, not ManageBac's marks (those stay in ManageBac)
        const sf = json<StudentAssignments>(
          await mai("GET", `/v1/student-profile/${RC}/assignments`),
        );
        expect(sf.tasks.find((x) => x.title === "SP3 graded")).toMatchObject({
          state: "graded",
          mark: null,
          levels: [],
        });
        expect((await tara("GET", `/v1/student-profile/${RC}/assignments`)).statusCode).toBe(404);
      } finally {
        await su.query(
          "delete from k12_result where task_id in (select id from k12_task where ext_id like 'sp3-%')",
        );
        await su.query("delete from k12_task where ext_id like 'sp3-%'");
      }
      // SP-4a: the family sees the ManageBac notes shared with parents; the profile tile counts them
      await su.query(
        `insert into k12_mb_behaviour (org_id, ext_id, learner_id, type_label, incident_at, to_parents, to_student, fetched_at)
         values ($1, '81001', $2, 'Uniform', '2026-12-10T03:00:00Z', true, false, now()),
                ($1, '81002', $2, 'MAP Test Results', '2026-12-11T03:00:00Z', false, true, now())`,
        [NOVA, RC],
      );
      try {
        const bs = json<StudentBehaviour>(
          await admin("GET", `/v1/student-profile/${RC}/behaviour`),
        );
        expect(bs.groups.conduct).toBeGreaterThanOrEqual(1);
        expect(bs.notes.map((n) => n.type)).toEqual(
          expect.arrayContaining(["Uniform", "MAP Test Results"]),
        );
        expect(bs.canAdd).toBe(true);
        const bf = json<StudentBehaviour>(await mai("GET", `/v1/student-profile/${RC}/behaviour`));
        const mbTypes = bf.notes.filter((n) => n.source === "managebac").map((n) => n.type);
        expect(mbTypes).toEqual(["Uniform"]);
        expect(bf.canAdd).toBe(false);
        expect(bf.notes.every((n) => n.source === "managebac" || n.toParents)).toBe(true);
        expect((await tara("GET", `/v1/student-profile/${RC}/behaviour`)).statusCode).toBe(404);
        const kp = json<StudentProfile>(await admin("GET", `/v1/student-profile/${RC}`));
        expect(kp.kpis.behaviour.year).toBe(bs.total);
      } finally {
        await su.query("delete from k12_mb_behaviour where ext_id in ('81001', '81002')");
      }
      // PF-1 (SP-5a grown): posts for one or several students, media on the Drive in chunks,
      // sharing per post, a student's post reviewed, comments and hearts per student's thread
      {
        const lin = await as(LINH_P);
        const LIN = (await su.query("select id from learner where principal_id = $1", [LINH_P]))
          .rows[0].id as string;
        const pv = async (c: Call, l = RC) =>
          json<PortfolioView>(await c("GET", `/v1/portfolio/${l}`));
        const titles = (v: PortfolioView) => v.posts.map((x) => x.title).sort();
        const v0 = await pv(ben);
        expect(v0).toMatchObject({
          viewer: "school",
          canAdd: true,
          storage: true,
          defaults: { shareStudents: false, shareFamilies: true },
        });
        const post = (c: Call, b: Record<string, unknown>) =>
          c("POST", "/v1/portfolio/posts", {
            onDate: "2026-12-10",
            shareStudents: false,
            shareFamilies: true,
            status: "publish",
            ...b,
          });
        const note = json<PortfolioCreated & { ok: boolean }>(
          await post(ben, {
            learnerIds: [RC],
            title: "Thuyết trình khoa học",
            body: "Em trình bày rõ ràng.",
            links: [{ url: "https://onedrive.live.com/x", label: "Slide" }],
          }),
        );
        expect(note.post).toMatchObject({
          status: "published",
          canEdit: true,
          media: [{ kind: "link", name: "Slide", url: "https://onedrive.live.com/x" }],
        });
        await post(ben, {
          learnerIds: [RC],
          title: "Chỉ giáo viên",
          shareFamilies: false,
        });
        await post(ben, { learnerIds: [RC], title: "Nháp của thầy", status: "draft" });
        // a learner's status, a stranger's student, a future day are refused
        expect(
          (await post(ben, { learnerIds: [RC], title: "x", status: "submit" })).statusCode,
        ).toBe(400);
        expect(
          (await post(ben, { learnerIds: [RC], title: "x", onDate: "2099-01-01" })).statusCode,
        ).toBe(400);
        expect((await post(tara, { learnerIds: [RC], title: "x" })).statusCode).toBe(404);
        // a group photo for two students of the class, uploaded in chunks
        const bytes = Buffer.alloc(PORTFOLIO_CHUNK + 1000, 7);
        const ph = json<PortfolioCreated & { ok: boolean }>(
          await post(ben, {
            learnerIds: [RC, LIN],
            classId: A2E,
            title: "Mô hình núi lửa",
            shareStudents: true,
            files: [{ name: "nui-lua.jpg", mime: "image/jpeg", size: bytes.length }],
          }),
        );
        expect(ph.uploads).toHaveLength(1);
        expect(ph.post.learners.map((l) => l.id).sort()).toEqual([LIN, RC].sort());
        expect(
          (
            await post(ben, {
              learnerIds: [RC],
              title: "x",
              files: [{ name: "a.exe", mime: "application/x-msdownload", size: 9 }],
            })
          ).statusCode,
        ).toBe(400);
        const up = ph.uploads[0]!.id;
        // only the author sees it while it uploads
        expect(titles(await pv(mai))).not.toContain("Mô hình núi lửa");
        expect(
          json<{ reason: string }>(
            await ben("PUT", `/v1/portfolio/files/${up}/chunk?offset=5`, bytes.subarray(0, 10)),
          ).reason,
        ).toBe("offset");
        expect(
          json<{ done: boolean }>(
            await ben(
              "PUT",
              `/v1/portfolio/files/${up}/chunk?offset=0`,
              bytes.subarray(0, PORTFOLIO_CHUNK),
            ),
          ).done,
        ).toBe(false);
        expect(
          (
            await mai(
              "PUT",
              `/v1/portfolio/files/${up}/chunk?offset=${PORTFOLIO_CHUNK}`,
              bytes.subarray(PORTFOLIO_CHUNK),
            )
          ).statusCode,
        ).toBe(404);
        expect(
          json<{ done: boolean }>(
            await ben(
              "PUT",
              `/v1/portfolio/files/${up}/chunk?offset=${PORTFOLIO_CHUNK}`,
              bytes.subarray(PORTFOLIO_CHUNK),
            ),
          ).done,
        ).toBe(true);
        // the family: shared posts only, no draft, no school-only; a group post shows their child
        const fam = await pv(mai);
        expect(fam.viewer).toBe("guardian");
        expect(fam.canAdd).toBe(false);
        expect(titles(fam)).toEqual(["Mô hình núi lửa", "Thuyết trình khoa học"]);
        expect(fam.posts.find((x) => x.id === ph.post.id)!.learners).toEqual([
          { id: RC, name: expect.any(String) },
        ]);
        // another teacher's draft stays with its author
        expect(titles(await pv(admin))).not.toContain("Nháp của thầy");
        expect(titles(await pv(ben))).toContain("Nháp của thầy");
        // the family reads the photo through a short link
        const link = json<{ url: string }>(
          await mai("POST", `/v1/portfolio/files/${up}/link`, {}),
        ).url;
        const got = await api.inject({ method: "GET", url: link });
        expect(got.statusCode).toBe(200);
        expect(got.rawPayload.length).toBe(bytes.length);
        expect(got.headers["content-type"]).toBe("image/jpeg");
        expect(
          (await api.inject({ method: "GET", url: link.slice(0, -3) + "AAA" })).statusCode,
        ).toBe(404);
        // comments and hearts run per student's thread
        expect(
          (
            await mai("POST", `/v1/portfolio/posts/${ph.post.id}/comments`, {
              learnerId: RC,
              body: "Con giỏi quá!",
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await mai("POST", `/v1/portfolio/posts/${ph.post.id}/heart`, {
              learnerId: RC,
              on: true,
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await tara("POST", `/v1/portfolio/posts/${ph.post.id}/comments`, {
              learnerId: RC,
              body: "x",
            })
          ).statusCode,
        ).toBe(404);
        const rcThread = (await pv(ben)).posts.find((x) => x.id === ph.post.id)!;
        expect(rcThread.comments.map((x) => [x.body, x.authorRole])).toEqual([
          ["Con giỏi quá!", "guardian"],
        ]);
        expect(rcThread.hearts).toMatchObject({ count: 1, mine: false });
        expect((await pv(ben, LIN)).posts.find((x) => x.id === ph.post.id)!.comments).toEqual([]);
        expect((await pv(mai)).posts.find((x) => x.id === ph.post.id)!.hearts).toMatchObject({
          count: 1,
          mine: true,
        });
        // the student posts; it waits for a teacher, who returns it, then publishes it
        expect((await post(lin, { learnerIds: [LIN], title: "x" })).statusCode).toBe(400);
        expect(
          (await post(lin, { learnerIds: [RC], title: "x", status: "submit" })).statusCode,
        ).toBe(403);
        const mineP = json<PortfolioCreated & { ok: boolean }>(
          await post(lin, {
            learnerIds: [LIN],
            title: "Bài luận của em",
            body: "Em học được…",
            status: "submit",
          }),
        ).post;
        expect(mineP).toMatchObject({ status: "pending", canEdit: true, canReview: false });
        const feed = json<PortfolioFeed>(await admin("GET", "/v1/portfolio/feed?status=pending"));
        expect(feed.pending).toBeGreaterThanOrEqual(1);
        expect(feed.posts.map((x) => x.id)).toContain(mineP.id);
        expect(feed.posts.find((x) => x.id === mineP.id)!.canReview).toBe(true);
        expect(
          (
            await lin("POST", `/v1/portfolio/posts/${mineP.id}`, {
              action: "approve",
              shareStudents: true,
              shareFamilies: true,
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await admin("POST", `/v1/portfolio/posts/${mineP.id}`, {
              action: "return",
              note: "Thêm ảnh nhé",
            })
          ).statusCode,
        ).toBe(200);
        expect((await pv(lin, LIN)).posts.find((x) => x.id === mineP.id)).toMatchObject({
          status: "returned",
          review: { note: "Thêm ảnh nhé" },
        });
        expect(
          (await lin("POST", `/v1/portfolio/posts/${mineP.id}`, { action: "submit" })).statusCode,
        ).toBe(200);
        expect(
          (
            await admin("POST", `/v1/portfolio/posts/${mineP.id}`, {
              action: "approve",
              shareStudents: true,
              shareFamilies: true,
            })
          ).statusCode,
        ).toBe(200);
        expect((await pv(admin, LIN)).posts.find((x) => x.id === mineP.id)!.status).toBe(
          "published",
        );
        // the learner sees what is shared with students and their own; stars their own
        expect(titles(await pv(lin, LIN))).toEqual(["Bài luận của em", "Mô hình núi lửa"]);
        expect(
          (
            await lin("POST", `/v1/portfolio/posts/${ph.post.id}`, {
              action: "star",
              learnerId: LIN,
            })
          ).statusCode,
        ).toBe(200);
        expect((await pv(lin, LIN)).posts.find((x) => x.id === ph.post.id)!.starred).toBe(true);
        expect((await pv(ben)).posts.find((x) => x.id === ph.post.id)!.starred).toBe(false);
        // the feed and a class's students for the composer
        const bf = json<PortfolioFeed>(await ben("GET", `/v1/portfolio/feed?classId=${A2E}`));
        expect(bf.classes.map((c) => c.id)).toContain(A2E);
        expect(bf.posts.map((x) => x.title)).toContain("Mô hình núi lửa");
        const ro = json<PortfolioClassRoster>(await ben("GET", `/v1/portfolio/classes/${A2E}`));
        expect(ro.students.map((x) => x.id)).toEqual(expect.arrayContaining([RC, LIN]));
        expect((await mai("GET", "/v1/portfolio/feed")).statusCode).toBe(404);
        // the family cannot edit; a stranger sees nothing
        expect(
          (await mai("POST", `/v1/portfolio/posts/${note.post.id}`, { action: "hide" })).statusCode,
        ).toBe(403);
        expect((await tara("GET", `/v1/portfolio/${RC}`)).statusCode).toBe(404);
        // the programme closes the portfolio to parents
        const st = json<PortfolioSettings>(await admin("GET", "/v1/portfolio/settings"));
        const prog = st.programmes[0]!;
        expect(
          (
            await admin("PUT", "/v1/portfolio/settings", {
              programmeId: prog.id,
              studentAccess: "read",
              parentAccess: "none",
              shareStudents: true,
              shareFamilies: false,
            })
          ).statusCode,
        ).toBe(200);
        const closed = await mai("GET", `/v1/portfolio/${RC}`);
        // (RC may be in several programmes: closed only when every one is closed)
        if (closed.statusCode === 200) expect(json<PortfolioView>(closed).viewer).toBe("guardian");
        else expect(closed.statusCode).toBe(404);
        // hiding trashes the files on the Drive
        expect(
          (await ben("POST", `/v1/portfolio/posts/${ph.post.id}`, { action: "hide" })).statusCode,
        ).toBe(200);
        expect([...driveFiles.values()].every((f) => f.trashed)).toBe(true);
        expect(titles(await pv(ben))).not.toContain("Mô hình núi lửa");
        await admin("PUT", "/v1/portfolio/settings", {
          programmeId: prog.id,
          studentAccess: "full",
          parentAccess: "read",
          shareStudents: false,
          shareFamilies: true,
        });
      }
      // PF-2: tags and levels at the post; a student's own tags; evidence by target; the report
      // card's evidence for a class's term; a post as a CAS / CE experience's evidence
      {
        const lin = await as(LINH_P);
        const LIN = (await su.query("select id from learner where principal_id = $1", [LINH_P]))
          .rows[0].id as string;
        const today = new Date(NOW + 7 * 3600_000).toISOString().slice(0, 10);
        const mk = async (c: Call, b: Record<string, unknown>) =>
          json<PortfolioCreated & { ok: boolean }>(
            await c("POST", "/v1/portfolio/posts", {
              onDate: today,
              shareStudents: true,
              shareFamilies: true,
              status: "publish",
              ...b,
            }),
          ).post;
        const p1 = await mk(ben, { learnerIds: [RC], classId: A2E, title: "Thuyết trình nhóm" });
        const tg = json<PortfolioTargets>(await ben("GET", `/v1/portfolio/posts/${p1.id}/targets`));
        expect(tg).toMatchObject({ canLevel: true, learnerIds: [RC] });
        expect(tg.atl.map((a) => a.code)).toContain("communication");
        expect(tg.profile).toContain("Thinkers");
        const put = (c: Call, id: string, b: object) =>
          c("PUT", `/v1/portfolio/posts/${id}/tags`, b);
        const crit = tg.criteria[0];
        expect(
          (
            await put(ben, p1.id, {
              learnerIds: [RC],
              tags: [
                { target: "atl", targetId: "communication", level: "practitioner" },
                { target: "learner_profile", targetId: "Thinkers" },
                ...(crit
                  ? [
                      {
                        target: "criterion",
                        targetId: crit.id,
                        level: String(SCALE_RANGE[crit.scale].max),
                      },
                    ]
                  : []),
              ],
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await put(ben, p1.id, {
              learnerIds: [RC],
              tags: [{ target: "atl", targetId: "communication", level: "guru" }],
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await put(ben, p1.id, {
              learnerIds: [RC],
              tags: [{ target: "learner_profile", targetId: "Nope" }],
            })
          ).statusCode,
        ).toBe(422);
        expect((await put(tara, p1.id, { learnerIds: [RC], tags: [] })).statusCode).toBe(404);
        const seen = json<PortfolioView>(await mai("GET", `/v1/portfolio/${RC}`)).posts.find(
          (x) => x.id === p1.id,
        )!;
        expect(seen.tags.find((x) => x.target === "atl")).toMatchObject({
          level: "practitioner",
          levelLabel: "Practitioner",
        });
        expect(seen.canTag).toBe(false);
        // a student tags their own post (ATL, profile, outcomes), never with a level
        const own = json<PortfolioCreated & { ok: boolean }>(
          await lin("POST", "/v1/portfolio/posts", {
            learnerIds: [LIN],
            title: "Em tự đánh giá",
            onDate: today,
            shareStudents: true,
            shareFamilies: true,
            status: "submit",
          }),
        ).post;
        expect(own.canTag).toBe(true);
        expect(
          (
            await put(lin, own.id, {
              learnerIds: [LIN],
              tags: [{ target: "atl", targetId: "reflection", level: "expert" }],
            })
          ).statusCode,
        ).toBe(403);
        if (crit)
          expect(
            (
              await put(lin, own.id, {
                learnerIds: [LIN],
                tags: [{ target: "criterion", targetId: crit.id }],
              })
            ).statusCode,
          ).toBe(403);
        expect(
          (
            await put(admin, own.id, {
              learnerIds: [LIN],
              tags: [{ target: "atl", targetId: "critical-thinking", level: "learner" }],
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await put(lin, own.id, {
              learnerIds: [LIN],
              tags: [{ target: "learner_profile", targetId: "Reflective" }],
            })
          ).statusCode,
        ).toBe(200);
        const ownTags = json<PortfolioView>(await lin("GET", `/v1/portfolio/${LIN}`)).posts.find(
          (x) => x.id === own.id,
        )!.tags;
        expect(ownTags.map((x) => [x.targetId, x.level])).toEqual([
          ["critical-thinking", "learner"],
          ["Reflective", null],
        ]);
        // the family's evidence by target
        const ev = json<PortfolioEvidence>(await mai("GET", `/v1/portfolio/${RC}/evidence`));
        expect(ev.targets.find((x) => x.targetId === "communication")!.items).toEqual([
          expect.objectContaining({ postId: p1.id, levelLabel: "Practitioner" }),
        ]);
        expect((await tara("GET", `/v1/portfolio/${RC}/evidence`)).statusCode).toBe(404);
        // the class's term: the post shows for RC; the teacher picks it for the report card
        const ce = json<ClassPortfolioEvidence>(
          await ben("GET", `/v1/portfolio/class-evidence?classId=${A2E}`),
        );
        expect(ce.canEdit).toBe(true);
        if (ce.term && ce.term.from <= today && ce.term.to >= today) {
          const row = ce.learners.find((l) => l.learnerId === RC)!;
          expect(row.posts.map((x) => x.id)).toContain(p1.id);
          const setEv = (c: Call, postIds: string[]) =>
            c("PUT", "/v1/portfolio/class-evidence", {
              classId: A2E,
              termId: ce.term!.id,
              learnerId: RC,
              postIds,
            });
          expect((await setEv(ben, [p1.id])).statusCode).toBe(200);
          expect((await setEv(tara, [p1.id])).statusCode).toBe(403);
          expect((await setEv(ben, [own.id])).statusCode).toBe(422);
          const again = json<ClassPortfolioEvidence>(
            await ben("GET", `/v1/portfolio/class-evidence?classId=${A2E}&termId=${ce.term.id}`),
          );
          expect(again.learners.find((l) => l.learnerId === RC)!.chosen).toEqual([p1.id]);
          await su.query("delete from k12_term_evidence");
        }
        expect((await mai("GET", `/v1/portfolio/class-evidence?classId=${A2E}`)).statusCode).toBe(
          404,
        );
        // a post becomes a CE experience's evidence, once
        const rr = json<CoreRoster>(await admin("GET", "/v1/ib-core/ce/roster"));
        const cl = rr.rows[0]?.learnerId;
        if (cl) {
          const exp = json<{ id: string }>(
            await admin("POST", `/v1/ib-core/ce/learners/${cl}/experiences`, {
              title: "Dọn rác",
              plannedHours: 2,
              outcomes: ["LO1"],
            }),
          ).id;
          const cp = await mk(admin, { learnerIds: [cl], title: "Ảnh buổi dọn rác" });
          expect(
            (
              await admin("POST", `/v1/portfolio/posts/${cp.id}/core`, {
                learnerId: cl,
                experienceId: exp,
              })
            ).statusCode,
          ).toBe(200);
          expect(
            (
              await admin("POST", `/v1/portfolio/posts/${cp.id}/core`, {
                learnerId: cl,
                experienceId: exp,
              })
            ).statusCode,
          ).toBe(409);
          const ws = json<CoreWorksheet>(await admin("GET", `/v1/ib-core/ce/learners/${cl}`));
          expect(ws.experiences.find((x) => x.id === exp)!.entries[0]).toMatchObject({
            kind: "evidence",
            portfolioPost: { id: cp.id, title: "Ảnh buổi dọn rác" },
          });
          expect(
            (
              await mai("POST", `/v1/portfolio/posts/${cp.id}/core`, {
                learnerId: cl,
                experienceId: exp,
              })
            ).statusCode,
          ).toBe(404);
          await su.query("delete from k12_core_experience");
        }
        await su.query("delete from k12_portfolio_tag");
      }
      // K12-C1: the class list — programme, subject, teachers, counts; the school side only
      {
        const cl = json<SchoolClassList>(await admin("GET", "/v1/school/classes"));
        const a2e = cl.classes.find((x) => x.classId === A2E)!;
        expect(a2e).toMatchObject({ current: true, students: expect.any(Number) });
        expect(a2e.students).toBeGreaterThanOrEqual(1);
        expect(a2e.attendance).not.toBeUndefined();
        expect(a2e.programme.name).toBeTruthy();
        const benView = json<SchoolClassList>(await ben("GET", "/v1/school/classes?range=all"));
        expect(benView.range).toBe("all");
        expect(benView.classes.length).toBeGreaterThanOrEqual(cl.classes.length);
        expect(benView.classes.some((x) => x.mine)).toBe(true);
        expect((await mai("GET", "/v1/school/classes")).statusCode).toBe(404);
      }
      // WF-1: teacher load in periods a week from the timetable; FTE halves the standard
      {
        const wf = async () => json<K12WorkforceView>(await admin("GET", "/v1/workforce/k12"));
        const w0 = await wf();
        expect(w0.settings).toMatchObject({ standard: 32, minimum: 25, shortage: 20 });
        expect(Object.values(w0.bands).reduce((a, b) => a + b, 0)).toBe(w0.teachers.length);
        const busy = w0.teachers.find((x) => x.periods > 0);
        expect(busy).toBeTruthy();
        expect(busy!.classes.some((k) => k.role === "teacher" && k.periods > 0)).toBe(true);
        expect(busy!.periodsYear).toBeGreaterThan(0);
        expect(
          (await admin("PUT", `/v1/workforce/k12/teachers/${busy!.teacherId}`, { fte: 0.5 }))
            .statusCode,
        ).toBe(200);
        const w1 = (await wf()).teachers.find((x) => x.teacherId === busy!.teacherId)!;
        expect(w1).toMatchObject({ fte: 0.5, standard: 16, minimum: 12.5, shortage: 10 });
        expect(
          (
            await admin("PUT", "/v1/workforce/k12/settings", {
              standard: 30,
              minimum: 31,
              shortage: 20,
              weeks: null,
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await admin("PUT", "/v1/workforce/k12/settings", {
              standard: 30,
              minimum: 24,
              shortage: 18,
              weeks: 36,
            })
          ).statusCode,
        ).toBe(200);
        expect((await wf()).settings).toMatchObject({ standard: 30, weeks: 36 });
        expect((await mai("GET", "/v1/workforce/k12")).statusCode).toBe(404);
        expect(
          (
            await ben("PUT", "/v1/workforce/k12/settings", {
              standard: 30,
              minimum: 24,
              shortage: 18,
              weeks: 36,
            })
          ).statusCode,
        ).toBe(403);
        // WF-2a: B duties at the school's rates (auto + by hand); the exception counts in A
        const w2 = await wf();
        expect(w2.rates.find((r) => r.code === "homeroom")).toMatchObject({
          periods: 0.5,
          auto: true,
        });
        const t2 = w2.teachers.find((x) => x.teacherId === busy!.teacherId)!;
        expect(t2.aPeriods).toBe(t2.periods);
        expect(t2.exception).toBeNull();
        expect(w2.areas.areas.length).toBeGreaterThan(0);
        expect(w2.areas.areas.flatMap((a) => a.subjects).some((x) => x.classes > 0)).toBe(true);
        // a duty by hand: only a manual code
        expect(
          (
            await admin("POST", `/v1/workforce/k12/teachers/${busy!.teacherId}/duties`, {
              code: "homeroom",
              quantity: 1,
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await admin("POST", `/v1/workforce/k12/teachers/${busy!.teacherId}/duties`, {
              code: "learning_support",
              quantity: 2,
              note: "2 nhóm",
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await ben("POST", `/v1/workforce/k12/teachers/${busy!.teacherId}/duties`, {
              code: "cca",
              quantity: 1,
            })
          ).statusCode,
        ).toBe(403);
        // the school's rate changes what B counts
        expect(
          (
            await admin("PUT", "/v1/workforce/k12/rates", {
              rates: [
                {
                  code: "learning_support",
                  label: "Hỗ trợ học tập",
                  unit: "each",
                  periods: 1.5,
                  active: true,
                },
              ],
            })
          ).statusCode,
        ).toBe(200);
        const t3 = (await wf()).teachers.find((x) => x.teacherId === busy!.teacherId)!;
        const ls = t3.dutyLines.find((l) => l.code === "learning_support")!;
        expect(ls).toMatchObject({
          source: "manual",
          quantity: 2,
          rate: 1.5,
          periods: 3,
          label: "Hỗ trợ học tập",
        });
        expect(t3.bPeriods).toBeGreaterThanOrEqual(3);
        expect(t3.band).toBe(t2.band);
        // exception: move that duty into A — out of B, into A and the band
        expect(
          (
            await admin("PUT", `/v1/workforce/k12/teachers/${busy!.teacherId}/exception`, {
              exception: { periods: 3, source: "auto:nope", note: "Duyệt bởi BGH" },
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await admin("PUT", `/v1/workforce/k12/teachers/${busy!.teacherId}/exception`, {
              exception: { periods: 3, source: ls.key, note: "Duyệt bởi BGH" },
            })
          ).statusCode,
        ).toBe(200);
        const t4 = (await wf()).teachers.find((x) => x.teacherId === busy!.teacherId)!;
        expect(t4.aPeriods).toBe(Math.round((t4.periods + 3) * 10) / 10);
        expect(t4.exception).toMatchObject({ periods: 3, source: ls.key, note: "Duyệt bởi BGH" });
        expect(t4.dutyLines.find((l) => l.key === ls.key)!.inA).toBe(true);
        expect(t4.bPeriods).toBe(Math.round((t3.bPeriods - 3) * 10) / 10);
        // deleting the duty takes the exception that moved it
        expect(
          (await admin("DELETE", `/v1/workforce/k12/duties/${ls.key.slice(5)}`)).statusCode,
        ).toBe(200);
        const t5 = (await wf()).teachers.find((x) => x.teacherId === busy!.teacherId)!;
        expect(t5.exception).toBeNull();
        expect(t5.dutyLines.some((l) => l.code === "learning_support")).toBe(false);
        // periods added with a note, then cleared
        expect(
          (
            await admin("PUT", `/v1/workforce/k12/teachers/${busy!.teacherId}/exception`, {
              exception: { periods: 2, source: null, note: "Dạy bù học kỳ I" },
            })
          ).statusCode,
        ).toBe(200);
        expect((await wf()).teachers.find((x) => x.teacherId === busy!.teacherId)!.aPeriods).toBe(
          Math.round((t5.periods + 2) * 10) / 10,
        );
        expect(
          (
            await admin("PUT", `/v1/workforce/k12/teachers/${busy!.teacherId}/exception`, {
              exception: null,
            })
          ).statusCode,
        ).toBe(200);
        await su.query("delete from k12_duty_rate");
      }
      // WF-2b: next year's plan — scenarios, classes set by the school, leavers and hires
      {
        const made = json<{ ok: boolean; id: string }>(
          await admin("POST", "/v1/workforce/k12/scenarios", { name: "Kế hoạch 2027-2028" }),
        );
        expect(made.ok).toBe(true);
        expect((await ben("POST", "/v1/workforce/k12/scenarios", { name: "x" })).statusCode).toBe(
          403,
        );
        expect((await ben("GET", "/v1/workforce/k12/scenarios")).statusCode).toBe(404);
        expect((await mai("GET", `/v1/workforce/k12/scenarios/${made.id}`)).statusCode).toBe(404);
        const plan = async () =>
          json<K12PlanView>(await admin("GET", `/v1/workforce/k12/scenarios/${made.id}`));
        const p0 = await plan();
        expect(p0.scenario).toMatchObject({ name: "Kế hoạch 2027-2028", retention: 95 });
        expect(p0.grades.length).toBeGreaterThan(0);
        const area = p0.areas.find((a) => a.lines.some((l) => l.periods > 0) && a.teachers.length)!;
        expect(area).toBeTruthy();
        const line = area.lines.find((l) => l.periods > 0)!;
        const t = area.teachers[0]!;
        const body = (o: Partial<K12ScenarioInput>): K12ScenarioInput => ({
          name: p0.scenario.name,
          note: null,
          retention: 95,
          intake: {},
          lines: [],
          staff: [],
          hires: [],
          chosen: false,
          ...o,
        });
        // one more class of the line; the teacher leaves; one hire in the group
        expect(
          (
            await admin(
              "PUT",
              `/v1/workforce/k12/scenarios/${made.id}`,
              body({
                lines: [
                  {
                    gradeId: line.gradeId,
                    subjectId: line.subjectId,
                    classes: line.classes + 1,
                    periods: line.periods,
                  },
                ],
              }),
            )
          ).statusCode,
        ).toBe(200);
        const p1 = await plan();
        const a1 = p1.areas.find((a) => a.key === area.key)!;
        expect(a1.demand).toBeCloseTo(area.demand + line.periods, 1);
        expect(
          a1.lines.find((l) => l.subjectId === line.subjectId && l.gradeId === line.gradeId)!.set,
        ).toBe(true);
        expect(
          (
            await admin(
              "PUT",
              `/v1/workforce/k12/scenarios/${made.id}`,
              body({
                staff: [{ teacherId: t.teacherId, leaving: true, fte: null }],
                hires: [{ id: "h1", area: area.key, label: "GV mới", fte: 1 }],
                chosen: true,
              }),
            )
          ).statusCode,
        ).toBe(200);
        const p2 = await plan();
        const a2 = p2.areas.find((a) => a.key === area.key)!;
        expect(a2.supply).toBeLessThan(area.supply);
        expect(a2.hired).toBe(p2.standard);
        expect(a2.teachers.find((x) => x.teacherId === t.teacherId)!.leaving).toBe(true);
        expect(p2.totals.leaving).toBe(1);
        expect(a2.fte).toBeCloseTo(a2.gap / p2.standard, 1);
        // unknown grade refused; one chosen plan at a time
        expect(
          (
            await admin(
              "PUT",
              `/v1/workforce/k12/scenarios/${made.id}`,
              body({ intake: { "00000000-0000-4000-8000-000000000000": 5 } }),
            )
          ).statusCode,
        ).toBe(422);
        const copy = json<{ id: string }>(
          await admin("POST", "/v1/workforce/k12/scenarios", {
            name: "Phương án B",
            copyOf: made.id,
          }),
        );
        const pc = json<K12PlanView>(await admin("GET", `/v1/workforce/k12/scenarios/${copy.id}`));
        expect(pc.scenario.hires).toHaveLength(1);
        expect(pc.scenario.chosen).toBe(false);
        expect(
          (
            await admin(
              "PUT",
              `/v1/workforce/k12/scenarios/${copy.id}`,
              body({ name: "Phương án B", chosen: true }),
            )
          ).statusCode,
        ).toBe(200);
        const list = json<{ scenarios: K12ScenarioSummary[] }>(
          await admin("GET", "/v1/workforce/k12/scenarios"),
        );
        expect(list.scenarios.filter((x) => x.chosen).map((x) => x.id)).toEqual([copy.id]);
        expect((await admin("DELETE", `/v1/workforce/k12/scenarios/${copy.id}`)).statusCode).toBe(
          200,
        );
        expect((await admin("DELETE", `/v1/workforce/k12/scenarios/${made.id}`)).statusCode).toBe(
          200,
        );
        expect((await admin("GET", `/v1/workforce/k12/scenarios/${made.id}`)).statusCode).toBe(404);
      }
      // WF-2c: hiring — positions from the chosen plan, candidates by stage, erasure after 12 months
      {
        const sc = json<{ id: string }>(
          await admin("POST", "/v1/workforce/k12/scenarios", { name: "Tuyển 2027" }),
        );
        const p0 = json<K12PlanView>(await admin("GET", `/v1/workforce/k12/scenarios/${sc.id}`));
        const area = p0.areas[0]!.key;
        expect(
          (
            await admin("PUT", `/v1/workforce/k12/scenarios/${sc.id}`, {
              name: "Tuyển 2027",
              note: null,
              retention: 95,
              intake: {},
              lines: [],
              staff: [],
              hires: [{ id: "h1", area, label: "GV Hoá", fte: 1 }],
              chosen: true,
            })
          ).statusCode,
        ).toBe(200);
        expect((await ben("GET", "/v1/workforce/k12/hiring")).statusCode).toBe(404);
        const h0 = json<K12HiringView>(await admin("GET", "/v1/workforce/k12/hiring"));
        expect(h0.plan?.id).toBe(sc.id);
        const sug = h0.suggestions.find((x) => x.kind === "hire")!;
        expect(sug).toMatchObject({ area, label: "GV Hoá", fte: 1, hireId: "h1" });
        const pos = json<{ ok: boolean; id: string }>(
          await admin("POST", "/v1/workforce/k12/hiring/positions", {
            title: "Giáo viên Hoá DP",
            area,
            fte: 1,
            urgency: "high",
            hireBy: "2027-05-31",
            reason: null,
            scenarioId: sc.id,
            hireId: "h1",
          }),
        );
        expect(pos.ok).toBe(true);
        // the same hire twice: refused; the suggestion is gone
        expect(
          (
            await admin("POST", "/v1/workforce/k12/hiring/positions", {
              title: "x",
              area,
              fte: 1,
              urgency: "normal",
              hireBy: null,
              reason: null,
              scenarioId: sc.id,
              hireId: "h1",
            })
          ).statusCode,
        ).toBe(422);
        const h1 = json<K12HiringView>(await admin("GET", "/v1/workforce/k12/hiring"));
        expect(h1.suggestions.some((x) => x.hireId === "h1")).toBe(false);
        expect(h1.totals.open).toBe(1);
        const cand = (o: object) =>
          admin("POST", `/v1/workforce/k12/hiring/positions/${pos.id}/candidates`, {
            name: "Ứng viên A",
            email: "ung.vien.a@example.com",
            phone: "0900 000 000",
            source: "referral",
            cvUrl: "https://drive.google.com/file/d/x",
            note: "Giới thiệu từ tổ Khoa học",
            ...o,
          });
        expect((await cand({ cvUrl: "http://x.example.com/cv" })).statusCode).toBe(400);
        const c1 = json<{ ok: boolean; id: string }>(await cand({}));
        expect(c1.ok).toBe(true);
        expect((await cand({ email: "UNG.VIEN.A@example.com" })).statusCode).toBe(422);
        expect(
          (
            await admin("POST", `/v1/workforce/k12/hiring/candidates/${c1.id}/events`, {
              stage: "interview",
              interviewAt: "2027-01-12T02:00:00Z",
              text: "Mời phỏng vấn",
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await ben("POST", `/v1/workforce/k12/hiring/candidates/${c1.id}/events`, {
              text: "x",
            })
          ).statusCode,
        ).toBe(403);
        const v1 = json<K12PositionView>(
          await admin("GET", `/v1/workforce/k12/hiring/positions/${pos.id}`),
        );
        expect(v1.position.stages.interview).toBe(1);
        expect(v1.position.nextInterview).toBe("2027-01-12T02:00:00.000Z");
        expect(v1.candidates[0]!.events.map((e) => e.kind)).toEqual([
          "interview",
          "stage",
          "added",
        ]);
        // the audit keeps no candidate name or contact
        const aud = await su.query(
          "select count(*)::int as n from audit_event where resource::text ilike '%example.com%' or resource::text ilike '%Ứng viên%'",
        );
        expect(aud.rows[0].n).toBe(0);
        // a second candidate not hired; the position is filled; 12 months on, only the hired stays
        const c2 = json<{ id: string }>(
          await cand({ name: "Ứng viên B", email: "ung.vien.b@example.com" }),
        );
        await admin("POST", `/v1/workforce/k12/hiring/candidates/${c1.id}/events`, {
          stage: "hired",
        });
        await admin("POST", `/v1/workforce/k12/hiring/candidates/${c2.id}/events`, {
          stage: "rejected",
        });
        const put = (status: string) =>
          admin("PUT", `/v1/workforce/k12/hiring/positions/${pos.id}`, {
            title: "Giáo viên Hoá DP",
            area,
            fte: 1,
            urgency: "high",
            hireBy: "2027-05-31",
            reason: null,
            status,
          });
        expect((await put("filled")).statusCode).toBe(200);
        const v2 = json<K12PositionView>(
          await admin("GET", `/v1/workforce/k12/hiring/positions/${pos.id}`),
        );
        expect(v2.eraseOn).toBeTruthy();
        expect((await cand({ email: "c@example.com" })).statusCode).toBe(422);
        await su.query(
          "update k12_wf_position set closed_at = closed_at - interval '13 months' where id = $1",
          [pos.id],
        );
        const v3 = json<K12PositionView>(
          await admin("GET", `/v1/workforce/k12/hiring/positions/${pos.id}`),
        );
        expect(v3.candidates.map((x) => x.id)).toEqual([c1.id]);
        await put("filled"); // a write erases what is due
        const left = await su.query(
          "select count(*)::int as n from k12_wf_candidate where id = $1",
          [c2.id],
        );
        expect(left.rows[0].n).toBe(0);
        expect(
          (await admin("DELETE", `/v1/workforce/k12/hiring/candidates/${c1.id}`)).statusCode,
        ).toBe(200);
        expect(
          (await admin("DELETE", `/v1/workforce/k12/hiring/positions/${pos.id}`)).statusCode,
        ).toBe(200);
        expect((await admin("DELETE", `/v1/workforce/k12/scenarios/${sc.id}`)).statusCode).toBe(
          200,
        );
      }
      // IB-1: IB Manager — advisors by role; PP only in the last MYP year; OGC's choice stays
      {
        const ib = json<IbManagerView>(await admin("GET", "/v1/ib-manager"));
        const mypP = ib.programmes.find((x) => x.preset === "ib_myp")!;
        expect(mypP).toBeTruthy();
        const v = json<IbManagerView>(await admin("GET", `/v1/ib-manager?programme=${mypP.id}`));
        expect(v.roles).toEqual(["homeroom", "ce", "cp", "pp"]);
        expect(v.canEdit).toBe(true);
        expect(v.students.length).toBeGreaterThan(0);
        const st = v.students[0]!;
        const teacher = v.teachers[0]!;
        const a = json<IbAssignResult & { ok: boolean }>(
          await admin("POST", "/v1/ib-manager/assign", {
            yearId: v.yearId,
            role: "ce",
            teacherId: teacher.id,
            learnerIds: v.students.map((x) => x.learnerId),
          }),
        );
        expect(a.changed).toBe(v.students.length);
        // PP is for the final MYP year only
        const pp = json<IbAssignResult>(
          await admin("POST", "/v1/ib-manager/assign", {
            yearId: v.yearId,
            role: "pp",
            teacherId: teacher.id,
            learnerIds: [st.learnerId],
          }),
        );
        expect(pp.changed + pp.skipped.length).toBe(1);
        if (!st.roles.includes("pp")) expect(pp.skipped[0]!.reason).toBe("role_not_for_grade");
        const v2 = json<IbManagerView>(await admin("GET", `/v1/ib-manager?programme=${mypP.id}`));
        expect(v2.students[0]!.advisors.ce).toMatchObject({ teacherId: teacher.id, source: "ogc" });
        expect(v2.coverage.find((c) => c.role === "ce")).toMatchObject({
          students: v2.students.length,
          assigned: v2.students.length,
        });
        expect(v2.load.find((l) => l.role === "ce")!.students).toBe(v2.students.length);
        // the family and a teacher with no academic role see nothing; a teacher cannot assign
        expect((await mai("GET", "/v1/ib-manager")).statusCode).toBe(404);
        expect(
          (
            await tara("POST", "/v1/ib-manager/assign", {
              yearId: v.yearId,
              role: "ce",
              teacherId: null,
              learnerIds: [st.learnerId],
            })
          ).statusCode,
        ).toBeGreaterThanOrEqual(400);
        for (const role of ["ce", "pp"])
          await admin("POST", "/v1/ib-manager/assign", {
            yearId: v.yearId,
            role,
            teacherId: null,
            learnerIds: v.students.map((x) => x.learnerId),
          });
      }
      // IB-2: MYP Community Engagement — propose, review, entries, progress, term evaluation
      {
        const rr = json<CoreRoster>(await admin("GET", "/v1/ib-core/ce/roster"));
        expect(rr.yearId).toBeTruthy();
        expect(rr.rows.length).toBeGreaterThan(0);
        const lid = rr.rows[0]!.learnerId;
        const made = json<{ ok: boolean; id: string }>(
          await admin("POST", `/v1/ib-core/ce/learners/${lid}/experiences`, {
            title: "Dọn rác bãi biển",
            plannedHours: 6,
            outcomes: ["LO2", "LO5"],
          }),
        );
        expect(made.ok).toBe(true);
        expect(
          (
            await admin("POST", `/v1/ib-core/experiences/${made.id}`, {
              action: "revise",
              note: "Thêm kế hoạch",
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await admin("POST", `/v1/ib-core/experiences/${made.id}/entries`, {
              kind: "meeting",
              body: "Gặp lần 1",
            })
          ).statusCode,
        ).toBe(200);
        await admin("POST", `/v1/ib-core/experiences/${made.id}/entries`, {
          kind: "note",
          body: "riêng",
        });
        expect(
          (
            await admin("POST", `/v1/ib-core/experiences/${made.id}/entries`, {
              kind: "reflection",
              body: "x",
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await admin("PUT", `/v1/ib-core/ce/learners/${lid}/progress`, {
              outcomes: ["LO2"],
              indicator: "on_track",
              completed: false,
            })
          ).statusCode,
        ).toBe(200);
        const ws = json<CoreWorksheet>(await admin("GET", `/v1/ib-core/ce/learners/${lid}`));
        expect(ws).toMatchObject({
          viewer: "school",
          canReview: true,
          progress: { outcomes: ["LO2"], indicator: "on_track" },
        });
        expect(ws.experiences[0]).toMatchObject({
          title: "Dọn rác bãi biển",
          state: "needs_revision",
          plannedHours: 6,
        });
        expect(ws.experiences[0]!.entries.map((e) => e.kind)).toEqual(["meeting", "note"]);
        if (ws.terms.length) {
          expect(
            (
              await admin("PUT", `/v1/ib-core/ce/learners/${lid}/term`, {
                termId: ws.terms[0]!.id,
                descriptor: "excellent",
                comment: "Tốt",
              })
            ).statusCode,
          ).toBe(200);
        }
        const r2 = json<CoreRoster>(await admin("GET", "/v1/ib-core/ce/roster")).rows.find(
          (r) => r.learnerId === lid,
        )!;
        expect(r2).toMatchObject({
          experiences: 1,
          plannedHours: 6,
          meetings: 1,
          outcomes: 1,
          indicator: "on_track",
        });
        // completed: every outcome, the worksheet locks
        await admin("PUT", `/v1/ib-core/ce/learners/${lid}/progress`, {
          outcomes: [],
          indicator: "excellent",
          completed: true,
        });
        expect(
          json<CoreWorksheet>(await admin("GET", `/v1/ib-core/ce/learners/${lid}`)).progress
            .outcomes,
        ).toHaveLength(7);
        // a teacher of the student reads (if they reach them) but reviews nothing
        const tr = await tara("GET", `/v1/ib-core/ce/learners/${lid}`);
        if (tr.statusCode === 200) expect(json<CoreWorksheet>(tr).canReview).toBe(false);
        expect(
          (
            await tara("PUT", `/v1/ib-core/ce/learners/${lid}/progress`, {
              outcomes: [],
              indicator: null,
              completed: false,
            })
          ).statusCode,
        ).toBeGreaterThanOrEqual(403);
        if (lid === RC) {
          const fam = json<CoreWorksheet>(await mai("GET", `/v1/ib-core/ce/learners/${lid}`));
          expect(fam.viewer).toBe("guardian");
          expect(fam.experiences[0]!.entries.map((e) => e.kind)).toEqual(["meeting"]);
        }
        await su.query(
          "delete from k12_core_experience; delete from k12_core_progress; delete from k12_core_term_eval",
        );
      }
      // IB-3: projects by milestones — details, steps, deadlines, entries, grades; who may do what
      {
        let kind: ProjectKind | null = null;
        let rr: ProjectRoster | null = null;
        for (const k of ["pp", "cp", "ee", "tok", "exhibition"] as const) {
          const r = json<ProjectRoster>(await admin("GET", `/v1/ib-projects/${k}/roster`));
          if (r.rows.length) {
            kind = k;
            rr = r;
            break;
          }
        }
        expect(kind).toBeTruthy();
        const lid = rr!.rows[0]!.learnerId;
        expect(rr!.rows[0]).toMatchObject({ status: "not_started", done: 0 });
        expect(rr!.canSetDeadlines).toBe(true);
        const steps = PROJECT_STEPS[kind!];
        const mine = steps.find((x) => x.by === "learner")!;
        const sup = steps.find((x) => x.by === "advisor")!;
        expect(
          (
            await admin("PUT", `/v1/ib-projects/${kind}/deadlines`, {
              yearId: rr!.yearId,
              deadlines: { [steps[0]!.code]: "2026-01-15", [steps[1]!.code]: "2027-05-01" },
            })
          ).statusCode,
        ).toBe(200);
        const post = (who: typeof admin, body: Record<string, unknown>) =>
          who("POST", `/v1/ib-projects/${kind}/learners/${lid}`, body);
        expect(
          (
            await post(admin, {
              action: "details",
              title: "Vườn rau trên sân thượng",
              question: "Làm sao trồng rau sạch ở trường?",
              subject: "",
              group: "",
            })
          ).statusCode,
        ).toBe(200);
        expect((await post(admin, { action: "step", code: sup.code })).statusCode).toBe(200);
        expect((await post(admin, { action: "step", code: "nope" })).statusCode).toBe(422);
        expect(
          (await post(admin, { action: "entry", kind: "meeting", body: "Gặp lần 1" })).statusCode,
        ).toBe(200);
        expect(
          (await post(admin, { action: "entry", kind: "note", body: "Ghi chú riêng" })).statusCode,
        ).toBe(200);
        // the school does not write the student's reflection
        expect(
          (await post(admin, { action: "entry", kind: "reflection", body: "x" })).statusCode,
        ).toBe(403);
        const grade = PROJECT_GRADES[kind!][0];
        if (grade) {
          const bad = grade.scale === "letter" ? "F" : 11;
          expect(
            (
              await post(admin, {
                action: "review",
                status: "submitted",
                grades: { [grade.key]: bad },
              })
            ).statusCode,
          ).toBe(422);
          const good = grade.scale === "letter" ? "B" : 6;
          expect(
            (
              await post(admin, {
                action: "review",
                status: "submitted",
                grades: { [grade.key]: good },
              })
            ).statusCode,
          ).toBe(200);
        }
        const list = json<{ projects: ProjectWorksheet[] }>(
          await admin("GET", `/v1/ib-projects/learners/${lid}`),
        ).projects;
        const ws = list.find((x) => x.kind === kind)!;
        expect(ws).toMatchObject({
          title: "Vườn rau trên sân thượng",
          canReview: true,
          viewer: "school",
        });
        expect(ws.steps.find((x) => x.code === sup.code)!.doneAt).toBeTruthy();
        expect(ws.steps[1]!.dueOn).toBe("2027-05-01");
        expect(ws.entries.map((e) => e.kind)).toEqual(["meeting", "note"]);
        const r2 = json<ProjectRoster>(
          await admin("GET", `/v1/ib-projects/${kind}/roster`),
        ).rows.find((x) => x.learnerId === lid)!;
        expect(r2).toMatchObject({ done: 1, meetings: 1, title: "Vườn rau trên sân thượng" });
        expect(r2.overdue).toBeGreaterThanOrEqual(steps[0]!.code === sup.code ? 0 : 1);
        if (grade) expect(r2.status).toBe("submitted");
        // a teacher who is not the supervisor or coordinator cannot set deadlines or review
        expect(
          (
            await tara("PUT", `/v1/ib-projects/${kind}/deadlines`, {
              yearId: rr!.yearId,
              deadlines: {},
            })
          ).statusCode,
        ).toBe(403);
        const tr = await tara("GET", `/v1/ib-projects/learners/${lid}`);
        if (tr.statusCode === 200)
          for (const p of json<{ projects: ProjectWorksheet[] }>(tr).projects)
            expect(p.canReview).toBe(false);
        expect(
          (await post(tara, { action: "step", code: sup.code })).statusCode,
        ).toBeGreaterThanOrEqual(403);
        // the family reads without the private note and writes nothing
        if (lid === RC) {
          const fam = json<{ projects: ProjectWorksheet[] }>(
            await mai("GET", `/v1/ib-projects/learners/${lid}`),
          ).projects.find((x) => x.kind === kind)!;
          expect(fam.viewer).toBe("guardian");
          expect(fam.entries.map((e) => e.kind)).toEqual(["meeting"]);
          expect(fam.portfolio).toEqual([]);
          expect((await post(mai, { action: "step", code: mine.code })).statusCode).toBe(403);
        }
        await su.query("delete from k12_project; delete from k12_project_deadline");
      }
      // SP-2c: the class's period attendance (read only), and the student card from homeroom days
      const cpa = json<ClassPeriodAttendance>(
        await admin("GET", `/v1/classes/${A2E}/period-attendance`),
      );
      expect(cpa.days).toEqual([{ date: "2026-12-18", labels: ["P3"] }]);
      expect(cpa.summary.find((x) => x.learnerId === RC)).toMatchObject({
        recorded: 1,
        absent: 1,
        rate: 0,
      });
      expect(cpa.cells).toEqual([
        { learnerId: RC, date: "2026-12-18", label: "P3", mark: "absent" },
      ]);
      const rcCard = json<StudentCard[]>(await admin("GET", "/v1/students")).find(
        (c) => c.learnerId === RC,
      )!;
      expect(rcCard.attendance).toMatchObject({
        marked: 18,
        present: 10,
        late: 3,
        absent: 5,
        pct: 72,
      });
      await admin("POST", "/v1/attendance/intel/rules", {
        tardyWindow: "term",
        tardyStage2: 2,
        tardyStage3: 3,
        unexcusedIntervention: 3,
        absenceMonitor: 5,
        rateConcern: 90,
      });
      const card2 = json<StudentCard[]>(await admin("GET", "/v1/students")).find(
        (c) => c.learnerId === RC,
      )!;
      expect(card2.care.level).toBe("support");
      expect(
        card2.care.evidence.filter((e) => e.kind === "attendance_rule").map((e) => e.text),
      ).toEqual([
        "Late 3 days (school rule: 3)",
        "Absent 5 days, excused or not (school rule: 5)",
        "Attendance 72.2% of homeroom days (school rule: under 90%)",
      ]);
      // SP-2d: every class's period attendance (the Classes tab of Attendance)
      await su.query(
        "insert into k12_mb_class_day (org_id, class_id, on_date, read_at, marks) values ($1, $2, '2026-12-18', now(), 1)",
        [NOVA, A2E],
      );
      const cpl = json<ClassesPeriodAttendance>(await admin("GET", "/v1/attendance/classes"));
      expect(cpl.classes.find((c) => c.classId === A2E)).toMatchObject({
        recorded: 1,
        absent: 1,
        rate: 0,
        lastDate: "2026-12-18",
      });
      expect(cpl.totals).toMatchObject({ absent: 1, classes: 1 });
      expect(
        json<ClassesPeriodAttendance>(
          await ben("GET", "/v1/attendance/classes?range=year"),
        ).classes.map((c) => c.classId),
      ).toEqual([A2E]);
      expect((await mai("GET", "/v1/attendance/classes")).statusCode).toBe(403);
    } finally {
      await su.query("delete from k12_contact_read");
      await su.query("delete from k12_contact_entry where parent_id is not null");
      await su.query("delete from k12_contact_entry");
      await su.query("delete from k12_contact_meeting");
      await su.query("delete from k12_gdpt_mark");
      await su.query(
        "set session_replication_role = replica; delete from k12_hoc_ba_release; set session_replication_role = origin",
      );
      await su.query("delete from k12_hoc_ba");
      await su.query("delete from k12_student_profile");
      await su.query("delete from k12_attendance_rules");
      await su.query("delete from k12_mb_class_attendance");
      await su.query("delete from k12_mb_class_day");
      await su.query("delete from k12_homeroom_attendance where marked_by = 'test'");
      await su.query("delete from k12_conduct where learner_id like 'l-hb3-%'");
      await su.query("delete from k12_homeroom_member where learner_id like 'l-hb3-%'");
      await su.query("delete from k12_homeroom where name = 'MYP-HR'");
      await su.query("delete from k12_enrolment where learner_id like 'l-hb3-%'");
      await su.query("delete from learner where id like 'l-hb3-%'");
      await su.query(
        "delete from k12_year where programme_id in (select id from k12_programme where name = 'HB3 MYP')",
      );
      await su.query(
        "delete from k12_grade where programme_id in (select id from k12_programme where name = 'HB3 MYP')",
      );
      await su.query("delete from k12_programme where name = 'HB3 MYP'");
      await su.query("update k12_subject set gdpt_assess = null, gdpt_tx = null");
      await su.query("delete from invoice_line where k12_item_id is not null");
      await su.query("delete from invoice where learner_id = 'l-rc2-test'");
      await su.query("delete from k12_fee_optin");
      await su.query("delete from k12_fee_discount");
      await su.query("delete from k12_fee_item");
      await su.query("delete from k12_house_point");
      await su.query("delete from k12_house_member");
      await su.query("delete from k12_house");
      await su.query("delete from k12_achievement");
      await su.query("delete from k12_award");
      await su.query("delete from k12_award_type");
      await su.query("delete from k12_behaviour");
      await su.query("delete from k12_conduct");
      await su.query("delete from k12_homeroom_member where learner_id = 'l-rc2-test'");
      await su.query("delete from k12_homeroom where name = 'CB-HR'");
      await su.query(
        "set session_replication_role = replica; delete from k12_report_release; set session_replication_role = origin",
      );
      await su.query("delete from k12_report_approval");
      await su.query("delete from k12_report_atl");
      await su.query("delete from k12_report_core");
      await su.query(
        "update k12_programme set preset = 'gdpt_lower' where preset in ('ib_myp', 'ib_dp', 'ib_pyp') and id in (select y.programme_id from k12_year y join k12_class k on k.year_id = y.id where k.class_id = $1)",
        [A2E],
      );
      await su.query("delete from k12_report_atl_skill");
      await su.query("delete from attendance where learner_id = 'l-rc2-test'");
      await su.query("delete from guardian_link where learner_id = 'l-rc2-test'");
      await su.query("delete from k12_term_grade where learner_id = 'l-rc2-test'");
      await su.query("delete from roster where learner_id = 'l-rc2-test'");
      await su.query("delete from k12_enrolment where learner_id = 'l-rc2-test'");
      await su.query("delete from learner where id = 'l-rc2-test'");
      await su.query("delete from k12_report_comment");
      await su.query("delete from k12_report_period");
      await su.query("delete from k12_term_grade where class_id = $1", [A2E]);
      await su.query(
        "delete from k12_result where task_id in (select id from k12_task where class_id = $1)",
        [A2E],
      );
      await su.query(
        "delete from roster where class_id = $1 and learner_id = (select id from learner where principal_id = 'iios-principal-learner-1')",
        [A2E],
      );
      await su.query("delete from k12_task where class_id = $1", [A2E]);
      await sam("POST", `/v1/classes/${A2E}/course`, { ref: null });
    }
  });

  it("QA-0: the QA role reads the compliance board (attendance taken, units planned), changes nothing", async () => {
    const admin = await as("iios-principal-admin-1");
    const sam = await as(SAM);
    const tara = await as(TARA_P);
    expect((await tara("GET", "/v1/school/qa/compliance")).statusCode).toBe(403);
    // only the school's administrator appoints QA
    const ben = await as("iios-principal-teacher-2");
    expect(
      (await ben("POST", "/v1/school/positions", { principal: TARA_P, kind: "qa" })).statusCode,
    ).toBe(403);
    const qa = json<{ id: string }>(
      await admin("POST", "/v1/school/positions", { principal: TARA_P, kind: "qa" }),
    ).id;
    expect(
      json<{ reason: string }>(
        await admin("POST", "/v1/school/positions", {
          principal: TARA_P,
          kind: "qa",
          programme: myp,
        }),
      ).reason,
    ).toBe("invalid");
    const o = await overview(tara);
    expect(o.scope).toMatchObject({ all: false, programmes: [], qa: true });
    expect(o.canManage).toBe(false);
    // a period of A2 Evening yesterday nobody marked; the homeroom check runs on school days
    await su.query(
      `insert into session (org_id, id, class_id, title, at) values ($1, 'qa-s1', $2, 'QA check', '2026-12-22T02:00:00Z')`,
      [NOVA, A2E],
    );
    const v = json<QaCompliance>(await tara("GET", "/v1/school/qa/compliance?date=2026-12-22"));
    expect(v.programmes.length).toBeGreaterThan(1);
    expect(v.gradebook.available).toBe(false);
    expect(v.attendance.date).toBe("2026-12-22");
    const p = v.attendance.items.find((x) => x.kind === "period" && x.id === A2E);
    expect(p).toMatchObject({ status: "missing", marked: 0 });
    expect(v.attendance.periods.missing).toBeGreaterThan(0);
    expect(v.attendance.periodsLevel).not.toBeNull();
    // a future day is refused for today; the window lists past school days only
    expect(
      json<QaCompliance>(await tara("GET", "/v1/school/qa/compliance?date=2099-01-01")).attendance
        .date,
    ).toBe("2026-12-23");
    // units: the class follows a course; its first unit runs from the year's start
    const k = (
      await su.query(
        `select k.subject_id, to_char(y.starts_on, 'YYYY-MM-DD') as starts_on, y.programme_id
           from k12_class k join k12_year y on y.id = k.year_id where k.class_id = $1`,
        [A2E],
      )
    ).rows[0] as { subject_id: string; starts_on: string; programme_id: string };
    const unitOf = async (week: string) =>
      json<QaCompliance>(
        await tara("GET", `/v1/school/qa/compliance?week=${week}`),
      ).units.items.find((x) => x.classId === A2E);
    expect((await unitOf(k.starts_on))!.status).toBe("no_unit");
    const ref = json<{ ref: string }>(
      await sam("POST", "/v1/courses", { title: "QA plan", school: { subject: k.subject_id } }),
    ).ref;
    const u = json<{ id: string }>(
      await sam("POST", `/v1/courses/${ref}/units`, { title: "First", weeks: 4 }),
    );
    await sam("POST", `/v1/courses/${ref}/units`, { title: "Second", weeks: 3 });
    await sam("POST", `/v1/classes/${A2E}/course`, { ref });
    expect(await unitOf(k.starts_on)).toMatchObject({
      status: "partial",
      unit: { title: "First", source: "ogc" },
      next: { title: "Second", ready: false },
    });
    const t = json<UnitTemplateView>(
      await sam("GET", `/v1/school/unit-templates/${k.programme_id}`),
    );
    const textKey = t.template.sections
      .flatMap((x) => x.components)
      .find((c) => c.kind === "text")!.key;
    await sam("POST", `/v1/courses/${ref}/units/${u.id}`, {
      revision: 1,
      answers: { [textKey]: "Planned" },
    });
    expect((await unitOf(k.starts_on))!.status).toBe("prepared");
    // the week after both units: nothing running
    const after = new Date(Date.parse(`${k.starts_on}T00:00:00Z`) + 8 * 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect((await unitOf(after))!.status).toBe("not_started");
    // QA-0b: a break (no lessons this week): the last school day, the next school week
    const paused = (
      await su.query(
        `update session set state = 'cancelled'
          where state = 'scheduled' and (at at time zone 'Asia/Ho_Chi_Minh')::date between '2026-12-17' and '2026-12-27'
            and class_id in (select k.class_id from k12_class k join k12_year y on y.id = k.year_id where y.programme_id = $1)
          returning id`,
        [k.programme_id],
      )
    ).rows.map((r) => r.id as string);
    try {
      const brk = json<QaCompliance>(
        await tara("GET", `/v1/school/qa/compliance?programme=${k.programme_id}`),
      );
      expect(brk.attendance).toMatchObject({ date: "2026-12-16", shiftedFrom: "2026-12-23" });
      expect(brk.units).toMatchObject({ week: "2026-12-28", shiftedFrom: "2026-12-21" });
      // a day or a week asked is kept
      const asked = json<QaCompliance>(
        await tara(
          "GET",
          `/v1/school/qa/compliance?programme=${k.programme_id}&date=2026-12-22&week=2026-12-21`,
        ),
      );
      expect(asked.attendance.shiftedFrom).toBeUndefined();
      expect(asked.units).toMatchObject({ week: "2026-12-21" });
      expect(asked.units.shiftedFrom).toBeUndefined();
    } finally {
      await su.query("update session set state = 'scheduled' where id = any($1)", [paused]);
    }
    // QA-1a: the term's measures, per class, with versioned thresholds
    const per = json<QaPeriodReport>(
      await tara("GET", `/v1/school/qa/period?programme=${k.programme_id}`),
    );
    expect(per.programme).toBe(k.programme_id);
    expect(per.terms.length).toBeGreaterThan(0);
    expect(per.thresholds.version).toBe("2026-12-v1");
    expect(per.metrics.map((m) => m.key)).toEqual(
      expect.arrayContaining([
        "planWeeks",
        "summative",
        "formativeRatio",
        "weeklyLoad",
        "unitReview",
        "gradedOnTime",
      ]),
    );
    const a2e = per.metrics.find((m) => m.key === "summative")!.items.find((i) => i.id === A2E);
    expect(a2e).toMatchObject({ value: 0, level: "red" });
    const plan = per.metrics.find((m) => m.key === "planWeeks")!.items.find((i) => i.id === A2E);
    expect(plan).toBeTruthy();
    // a semester (a term holding another) adds §5.3
    const sem = per.terms.find((x) => x.semester);
    if (sem) {
      const sv = json<QaPeriodReport>(
        await tara("GET", `/v1/school/qa/period?programme=${k.programme_id}&term=${sem.id}`),
      );
      expect(sv.semester).toBe(true);
      expect(sv.metrics.map((m) => m.key)).toEqual(
        expect.arrayContaining(["gradebookComplete", "reflection", "parallel"]),
      );
    }
    // thresholds: QA or the academic manager sets a new version from today or later
    const vals = {
      planWeeks: { green: 0.5, amber: 0.25 },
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
    expect(
      (await ben("POST", "/v1/school/qa/thresholds", { version: "x", from: "2027-01-01", ...vals }))
        .statusCode,
    ).toBe(403);
    expect(
      json<{ reason: string }>(
        await tara("POST", "/v1/school/qa/thresholds", {
          version: "old",
          from: "2026-12-01",
          ...vals,
        }),
      ).reason,
    ).toBe("from_in_past");
    expect(
      (
        await tara("POST", "/v1/school/qa/thresholds", {
          version: "2027-v2",
          from: "2027-01-04",
          ...vals,
        })
      ).statusCode,
    ).toBe(200);
    // not in force yet: replaced by the same name
    expect(
      (
        await tara("POST", "/v1/school/qa/thresholds", {
          version: "2027-v2",
          from: "2027-01-05",
          ...vals,
        })
      ).statusCode,
    ).toBe(200);
    const vs = json<QaPeriodReport>(
      await tara("GET", `/v1/school/qa/period?programme=${k.programme_id}`),
    ).versions;
    expect(vs).toEqual([{ version: "2027-v2", from: "2027-01-05", current: false }]);
    // from today: in force at once, never changed afterwards
    expect(
      (
        await tara("POST", "/v1/school/qa/thresholds", {
          version: "2026-12-v2",
          from: "2026-12-23",
          ...vals,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      json<{ reason: string }>(
        await tara("POST", "/v1/school/qa/thresholds", {
          version: "2026-12-v2",
          from: "2027-02-01",
          ...vals,
        }),
      ).reason,
    ).toBe("in_force");
    // QA-1b: the school year's measures (§5.4)
    const yv = json<QaPeriodReport>(
      await tara("GET", `/v1/school/qa/period?programme=${k.programme_id}&scope=year`),
    );
    expect(yv.year).toBeTruthy();
    expect(yv.metrics.every((m) => m.scope === "year")).toBe(true);
    expect(yv.metrics.map((m) => m.key)).toEqual(
      expect.arrayContaining(["frames", "plansApproved", "attendanceTaken", "nextYearPlans"]),
    );
    // QA-1b: a report frozen with QA's comment; the next compares with the one before
    const rep = (who: typeof tara, body: object) => who("POST", "/v1/school/qa/reports", body);
    expect((await rep(ben, { programme: k.programme_id, year: true, note: "" })).statusCode).toBe(
      403,
    );
    expect((await rep(tara, { programme: k.programme_id, note: "" })).statusCode).toBe(400);
    const r1 = json<{ id: string }>(
      await rep(tara, { programme: k.programme_id, term: per.term!, note: "Plans thin in week 3" }),
    ).id;
    const r2 = json<{ id: string }>(
      await rep(tara, { programme: k.programme_id, term: per.term!, note: "Better" }),
    ).id;
    const list = json<QaReportsView>(await tara("GET", "/v1/school/qa/reports"));
    expect(list.canWrite).toBe(true);
    expect(list.reports.map((r) => r.id)).toEqual(expect.arrayContaining([r1, r2]));
    const d2 = json<QaReportDetail>(await tara("GET", `/v1/school/qa/reports/${r2}`));
    expect(d2).toMatchObject({ scope: "term", note: "Better", previous: { id: r1 } });
    expect(d2.metrics.length).toBe(per.metrics.length);
    expect(d2.previous!.counts.summative).toEqual(
      per.metrics.find((m) => m.key === "summative")!.counts,
    );
    await expect(su.query("update k12_qa_report set note = 'x'")).rejects.toThrow(/new one/);
    await su.query(
      "set session_replication_role = replica; delete from k12_qa_report; set session_replication_role = origin",
    );
    await su.query("delete from k12_qa_threshold");
    // QA changes nothing
    expect((await tara("POST", `/v1/classes/${A2E}/course`, { ref: null })).statusCode).toBe(404);
    await sam("POST", `/v1/classes/${A2E}/course`, { ref: null });
    await su.query(`delete from session where id = 'qa-s1'`);
    await admin("POST", `/v1/school/positions/${qa}/end`, {});
    expect((await tara("GET", "/v1/school/qa/compliance")).statusCode).toBe(403);
  });

  it("AR-0: a narrowed staff member reaches only what the policy and the route table allow", async () => {
    const admin = await as("iios-principal-admin-1");
    const policy = (ref: string, rules: { action: string }[]) =>
      state.policies.set(ref, {
        ref,
        orgId: NOVA,
        name: ref,
        description: null,
        version: 1,
        status: "active",
        rules: rules as never,
        updatedAt: new Date(NOW).toISOString(),
        history: [],
      });
    policy("pol-marketing", [{ action: "brand:manage" }]);
    policy("pol-basic", []);
    try {
      // a marketing role: the brand page, nothing else of the staff's
      state.attachments.set(SAM, "pol-marketing");
      let sam = await as(SAM);
      expect((await sam("GET", "/v1/brand")).statusCode).toBe(200);
      expect((await sam("GET", "/v1/me/access")).statusCode).toBe(200);
      const no = await sam("GET", "/v1/students");
      expect(no.statusCode).toBe(403);
      expect(json<{ reason: string }>(no).reason).toBe("access_policy");
      expect((await sam("GET", "/v1/billing/invoices")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/admissions/leads")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/school")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/school/qa/compliance")).statusCode).toBe(403);
      // an academic position opens the school's academic routes (the handler narrows further)
      const qa = json<{ id: string }>(
        await admin("POST", "/v1/school/positions", { principal: SAM, kind: "qa" }),
      ).id;
      sam = await as(SAM);
      expect((await sam("GET", "/v1/school/qa/compliance")).statusCode).toBe(200);
      expect((await sam("GET", "/v1/school/managebac")).statusCode).toBe(403);
      await admin("POST", `/v1/school/positions/${qa}/end`, {});
      // "Basic" (a policy with no rule): only the person's own routes
      state.attachments.set(SAM, "pol-basic");
      sam = await as(SAM);
      expect((await sam("GET", "/v1/me/access")).statusCode).toBe(200);
      expect((await sam("GET", "/v1/avatars")).statusCode).toBe(200);
      expect((await sam("GET", "/v1/brand")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/dashboard")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/letters")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/school/qa/compliance")).statusCode).toBe(403);
      const denied = await su.query(
        `select count(*)::int as n from audit_event where action = 'route:access' and outcome = 'denied'`,
      );
      expect(denied.rows[0].n).toBeGreaterThan(0);
    } finally {
      state.attachments.delete(SAM);
      state.policies.delete("pol-marketing");
      state.policies.delete("pol-basic");
    }
    // without a policy, as before
    expect((await (await as(SAM))("GET", "/v1/students")).statusCode).toBe(200);
  });

  it("AR-1: the school's administrator narrows a staff member to Basic through IIOS, and lifts it", async () => {
    const admin = await as("iios-principal-admin-1");
    const put = (c: Call, rules: unknown[] | null) =>
      c("PUT", `/v1/access/members/${SAM}/role-policy`, { name: "Basic (no staff access)", rules });
    try {
      expect((await put(await as(SAM), [])).statusCode).toBe(403); // not an org admin
      expect(json<{ ok: boolean }>(await put(admin, [])).ok).toBe(true);
      const sam = await as(SAM);
      const me = json<{ narrowing: { state: string; rules: unknown[] } }>(
        await sam("GET", "/v1/me/access"),
      );
      expect(me.narrowing).toMatchObject({ state: "policy", rules: [] });
      expect((await sam("GET", "/v1/students")).statusCode).toBe(403);
      expect((await sam("GET", "/v1/avatars")).statusCode).toBe(200);
      expect(
        json<{ reason: string }>(
          await admin("PUT", `/v1/access/members/iios-principal-teacher-1/role-policy`, {
            name: "Basic (no staff access)",
            rules: [],
          }),
        ).reason,
      ).toBe("not_applicable");
    } finally {
      await put(admin, null);
    }
    expect((await (await as(SAM))("GET", "/v1/students")).statusCode).toBe(200);
  });

  it("AR-2: department roles give a staff member the union of their actions; none = Basic", async () => {
    const admin = await as("iios-principal-admin-1");
    const setRoles = (c: Call, roles: string[], centers?: string[]) =>
      c("PUT", `/v1/access/staff/${SAM}/roles`, { roles, ...(centers ? { centers } : {}) });
    const view = () =>
      admin("GET", "/v1/access/staff-roles").then((r) =>
        json<{
          roles: { key: string }[];
          staff: { principalId: string; state: string; roles: string[] }[];
        }>(r),
      );
    const center = (
      await su.query("select id from center where org_id = $1 order by id limit 1", [NOVA])
    ).rows[0].id as string;
    try {
      expect((await (await as(SAM))("GET", "/v1/access/staff-roles")).statusCode).toBe(403);
      const v0 = await view();
      expect(v0.roles.map((r) => r.key)).toContain("front_desk");
      expect(v0.staff.find((m) => m.principalId === SAM)?.state).toBe("legacy");
      expect((await setRoles(admin, ["root"])).statusCode).toBe(400);
      expect((await setRoles(admin, ["campus_coordinator"])).statusCode).toBe(422); // which campus?
      expect(json<{ ok: boolean }>(await setRoles(admin, ["finance_manager"])).ok).toBe(true);
      let sam = await as(SAM);
      expect((await sam("GET", "/v1/me/access")).json().allowed).toEqual(
        expect.arrayContaining(["billing:manage", "forecast:view"]),
      );
      expect((await sam("GET", "/v1/me/access")).json().allowed).not.toContain("admissions:manage");
      expect((await view()).staff.find((m) => m.principalId === SAM)).toMatchObject({
        state: "roles",
        roles: ["finance_manager"],
      });
      expect(
        json<{ ok: boolean }>(await setRoles(admin, ["campus_coordinator", "front_desk"], [center]))
          .ok,
      ).toBe(true);
      sam = await as(SAM);
      const me = json<{
        narrowing: { rules: { action: string; criteria?: { centerId?: string[] } }[] };
      }>(await sam("GET", "/v1/me/access"));
      // front desk gives students:view everywhere; the campus role adds schedules on its campus only
      expect(
        me.narrowing.rules.find((r) => r.action === "students:view")?.criteria,
      ).toBeUndefined();
      expect(me.narrowing.rules.find((r) => r.action === "schedule:manage")?.criteria).toEqual({
        centerId: [center],
      });
      expect(json<{ ok: boolean }>(await setRoles(admin, [])).ok).toBe(true);
      sam = await as(SAM);
      expect((await sam("GET", "/v1/students")).statusCode).toBe(403);
      expect((await view()).staff.find((m) => m.principalId === SAM)?.state).toBe("basic");
      expect(json<{ ok: boolean }>(await setRoles(admin, ["school_admin"])).ok).toBe(true);
      expect((await (await as(SAM))("GET", "/v1/students")).statusCode).toBe(200);
      expect((await view()).staff.find((m) => m.principalId === SAM)?.state).toBe("school_admin");
    } finally {
      await admin("PUT", `/v1/access/members/${SAM}/role-policy`, {
        name: "Basic (no staff access)",
        rules: null,
      });
      await su.query("delete from staff_access where principal_id = $1", [SAM]);
    }
  });

  it("K12-R-2: the MOET coordinator marks the programme's homerooms and lessons, decides its absences", async () => {
    const admin = await as("iios-principal-admin-1");
    const ben = await as("iios-principal-teacher-2");
    // Ben is not 6A1's form teacher: nothing to mark before he coordinates
    expect(json<HomeroomDay>(await ben("GET", "/v1/school/homeroom-attendance")).homerooms).toEqual(
      [],
    );
    const s1 = (
      await su.query(
        `select s.id from session s join k12_class k on k.class_id = s.class_id
          join k12_year y on y.id = k.year_id where y.programme_id = $1 order by s.at limit 1`,
        [lower],
      )
    ).rows[0]?.id as string | undefined;
    expect(s1).toBeTruthy();
    expect((await ben("GET", `/v1/sessions/${s1}/attendance`)).statusCode).toBe(404);
    expect(
      (
        await admin("POST", "/v1/school/positions", {
          principal: "iios-principal-teacher-2",
          kind: "coordinator",
          moet: true,
        })
      ).statusCode,
    ).toBe(200);
    const day = json<HomeroomDay>(await ben("GET", "/v1/school/homeroom-attendance"));
    expect(day.homerooms.map((h) => [h.name, h.mine])).toEqual([["6A1", false]]);
    // like staff: any day of the year
    expect(
      json<{ ok: boolean }>(
        await ben("POST", "/v1/school/homeroom-attendance", {
          homeroom: day.homeroom!.id,
          date: "2026-12-09",
          marks: [{ learner: L(2), mark: "present" }],
        }),
      ).ok,
    ).toBe(true);
    // the programme's lessons: he opens the register
    expect((await ben("GET", `/v1/sessions/${s1}/attendance`)).statusCode).toBe(200);
    const pos = json<SchoolPositions>(await admin("GET", "/v1/school/positions")).positions.find(
      (p) => p.principalId === "iios-principal-teacher-2",
    )!;
    expect(pos).toMatchObject({ moet: true, role: "teacher" });
    await admin("POST", `/v1/school/positions/${pos.id}/end`, {});
    expect((await ben("GET", `/v1/sessions/${s1}/attendance`)).statusCode).toBe(404);
  });

  // ── K12-MB-1 (ADR-090) ────────────────────────────────────────────────────────────────────
  it("K12-MB-1: a read-only ManageBac token; preview, then import the structure once", async () => {
    const calls: string[] = [];
    const MB: Record<string, unknown> = {
      "/v2p3/school": { school: { name: "SNA" } },
      "/v2p3/school/grades": {
        school: {
          programs: [
            { code: "myp", name: "IB MYP" },
            { code: "ms", name: "Middle School" },
            { code: "diploma", name: "IB DP" },
          ],
        },
      },
      "/v2p3/school/academic-years": {
        academic_years: {
          myp: {
            academic_years: [
              {
                id: 71,
                name: "August 2026 – June 2027",
                starts_on: "2026-08-10",
                ends_on: "2027-06-11",
                academic_terms: [
                  {
                    id: 711,
                    name: "First Semester - Quarter 1",
                    starts_on: "2026-08-10",
                    ends_on: "2026-10-04",
                  },
                  {
                    id: 712,
                    name: "First Semester ",
                    starts_on: "2026-10-05",
                    ends_on: "2027-01-01",
                  },
                ],
              },
            ],
          },
          ms: [
            {
              id: 81,
              name: "August 2026 – June 2027",
              starts_on: "2026-08-10",
              ends_on: "2027-06-11",
              academic_terms: [],
            },
          ],
          diploma: [
            {
              id: 91,
              name: "August 2026 – June 2027",
              starts_on: "2026-08-07",
              ends_on: "2027-06-11",
              academic_terms: [],
            },
          ],
          cp: [
            {
              id: 5,
              name: "August 2018 – July 2019",
              starts_on: "2018-08-01",
              ends_on: "2019-07-31",
            },
          ],
        },
      },
      "/v2p3/school/programs/myp/academic-years/71/calendar": {
        calendar: {
          start_date: "2026-12-14",
          end_date: "2027-01-08",
          days_off: [0, 6],
          dates: [
            "2026-12-14",
            "2026-12-15",
            "2026-12-16",
            "2026-12-17",
            "2026-12-18",
            "2027-01-04",
            "2027-01-05",
            "2027-01-06",
            "2027-01-07",
            "2027-01-08",
          ].map((date, i) => ({ date, rotation_day: i + 1 })),
        },
      },
      "/v2p3/school/programs/ms/academic-years/81/calendar": {
        calendar: { start_date: "2026-08-10", end_date: "2027-06-11", dates: [] },
      },
      "/v2p3/school/programs/diploma/academic-years/91/calendar": {
        calendar: { start_date: "2026-08-07", end_date: "2027-06-11", dates: [] },
      },
      "/v2p3/school/programs/myp/subjects": {
        subjects: [
          { id: 1001, name: "Mathematics", subject_group_id: 7 },
          { id: 1002, name: "Robotics", subject_group_id: 8 },
          { id: 1003, name: "Old", enabled: false },
          { id: 1004, name: "English", subject_group_id: 9 },
          { id: 1005, name: "English", subject_group_id: 10 },
        ],
        meta: { total_pages: 1 },
      },
      "/v2p3/school/programs/myp/subject-groups": {
        subject_groups: [
          { id: 7, name: "Mathematics" },
          { id: 8, name: "Design" },
          { id: 9, name: "Language Acquisition" },
          { id: 10, name: "Language and Literature" },
        ],
      },
      "/v2p3/school/programs/ms/subjects": {
        subjects: [
          { id: 2001, name: "Toán" },
          { id: 2002, name: "Giáo dục địa phương" },
        ],
      },
      "/v2p3/auth/permissions": {
        permissions: { students: ["index", "show"], classes: ["index"] },
      },
    };
    const fakeFetch = (async (
      url: string,
      init: { method: string; headers: Record<string, string> },
    ) => {
      const u = new URL(url);
      calls.push(`${init.method} ${u.pathname}`);
      const write = init.headers["auth-token"] === "a-token-that-can-write";
      const body =
        u.pathname === "/v2p3/auth/permissions" && write
          ? { permissions: { students: ["index", "update"] } }
          : MB[u.pathname];
      return {
        ok: body !== undefined,
        status: body === undefined ? 404 : 200,
        headers: new Headers(),
        json: async () => body,
      };
    }) as unknown as typeof fetch;
    const mbApi = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
      platform: { orgId: PLATFORM, orgName: "OGC Platform" },
      secretsKey: randomBytes(32),
      managebacFetch: fakeFetch,
    });
    await mbApi.ready();
    try {
      const callAs = async (principalId: string) => {
        const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId, orgId: NOVA }),
        });
        const g = ((await r.json()) as { grant: string }).grant;
        return (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
          mbApi.inject({
            method,
            url,
            headers: {
              authorization: `Bearer ${g}`,
              "x-ogc-org": NOVA,
              ...(method !== "GET" ? { "idempotency-key": key() } : {}),
            },
            ...(body !== undefined ? { payload: body as object } : {}),
          });
      };
      const admin = await callAs("iios-principal-admin-1");
      const sam = await callAs(SAM);
      expect(json<ManagebacView>(await admin("GET", "/v1/school/managebac"))).toMatchObject({
        connected: false,
        canConnect: true,
        secretsReady: true,
      });
      // only the org admin connects; a token that can write is refused
      expect(
        (
          await sam("PUT", "/v1/school/managebac", {
            host: "api.managebac.com",
            token: "a-read-only-token-123",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        json<{ reason: string }>(
          await admin("PUT", "/v1/school/managebac", {
            host: "api.managebac.com",
            token: "a-token-that-can-write",
          }),
        ).reason,
      ).toBe("token_can_write");
      expect(
        json<{ school: string }>(
          await admin("PUT", "/v1/school/managebac", {
            host: "api.managebac.com",
            token: "a-read-only-token-123",
          }),
        ),
      ).toMatchObject({ ok: true, school: "SNA", grants: 3 });
      const view = await admin("GET", "/v1/school/managebac");
      expect(json<ManagebacView>(view)).toMatchObject({
        connected: true,
        school: "SNA",
        grants: 3,
      });
      expect(view.body).not.toContain("a-read-only-token-123");
      const stored = (await su.query("select token_box from k12_mb_connection")).rows[0]
        .token_box as Buffer;
      expect(stored.toString("latin1")).not.toContain("a-read-only-token-123");

      // preview changes nothing
      const before = (await su.query("select count(*)::int n from k12_subject")).rows[0].n;
      const pre = json<{ structure: StructurePlan }>(
        await sam("POST", "/v1/school/managebac/structure", { apply: false }),
      ).structure;
      expect(pre.applied).toBe(false);
      expect((await su.query("select count(*)::int n from k12_subject")).rows[0].n).toBe(before);
      expect(pre.programmes.map((p) => [p.code, p.how])).toEqual([
        ["myp", "matched"],
        ["ms", "matched"],
        ["diploma", "missing"],
      ]);
      const myp = pre.years.find((y) => y.code === "myp")!;
      expect(myp).toMatchObject({ how: "matched", ogc: "2026-2027" }); // overlaps the OGC year
      expect(myp.terms.map((t) => t.how)).toEqual(["outside", "create"]); // Q1 starts before the OGC year
      expect(myp.holidays).toEqual([{ from: "2026-12-21", to: "2027-01-01", how: "create" }]);
      expect(pre.subjects.map((x) => [x.name, x.how])).toEqual([
        ["Mathematics", "matched"], // the IB subject OGC already has
        ["Robotics", "create"],
        ["English (Language Acquisition)", "create"], // one name, two groups: two subjects
        ["English (Language and Literature)", "create"],
        ["Toán", "matched"],
        ["Giáo dục địa phương", "create"],
      ]);
      expect(pre.counts).toMatchObject({ years: 0, terms: 1, holidays: 1, subjects: 4 });

      // import, then again: nothing twice
      const done = json<{ structure: StructurePlan }>(
        await sam("POST", "/v1/school/managebac/structure", { apply: true }),
      ).structure;
      expect(done.applied).toBe(true);
      const again = json<{ structure: StructurePlan }>(
        await sam("POST", "/v1/school/managebac/structure", { apply: true }),
      ).structure;
      expect(again.counts).toMatchObject({
        years: 0,
        terms: 0,
        holidays: 0,
        subjects: 0,
        linked: 0,
      });
      expect(again.subjects.map((x) => x.how)).toEqual([
        "linked",
        "linked",
        "linked",
        "linked",
        "linked",
        "linked",
      ]);
      const subj = (
        await su.query(
          "select name, group_name, source from k12_subject where source = 'managebac' order by name",
        )
      ).rows;
      expect(subj).toEqual([
        {
          name: "English (Language Acquisition)",
          group_name: "Language Acquisition",
          source: "managebac",
        },
        {
          name: "English (Language and Literature)",
          group_name: "Language and Literature",
          source: "managebac",
        },
        { name: "Giáo dục địa phương", group_name: "", source: "managebac" },
        { name: "Robotics", group_name: "Design", source: "managebac" },
      ]);
      expect(
        (await su.query("select label from k12_holiday where label = 'ManageBac'")).rows,
      ).toHaveLength(1);
      expect(
        json<ManagebacView>(await admin("GET", "/v1/school/managebac")).lastImport,
      ).toMatchObject({ applied: true, counts: { subjects: 0, linked: 0 } }); // the last import: nothing left to do
      // only GETs to /v2p3/, never people
      expect(calls.every((c) => c.startsWith("GET /v2p3/"))).toBe(true);
      expect(
        calls.some((c) =>
          /students|parents|teachers|memberships|year-groups|classes/.test(
            c.split(" ")[1]!.replace("/v2p3/auth/permissions", ""),
          ),
        ),
      ).toBe(false);
      // learners and teachers never reach it
      expect((await (await as(TARA_P))("GET", "/v1/school/managebac")).statusCode).toBe(403);
    } finally {
      await mbApi.close();
    }
  });

  // ── K12-MB-2a (ADR-091) ───────────────────────────────────────────────────────────────────
  it("K12-MB-2a: teachers invited or matched by e-mail, classes queued, then attached; year groups become homerooms", async () => {
    const queue = memoryDirectoryQueue();
    const { app: iios2 } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      identities: {
        async invite() {
          return { ok: true as const };
        },
        async signIn() {
          return null;
        },
        async states() {
          return [
            {
              principal: "iios-principal-teacher-1",
              email: "tara@school.example",
              state: "linked" as const,
            },
            {
              principal: "iios-principal-admin-1",
              email: "olivia@school.example",
              state: "linked" as const,
            },
          ];
        },
      },
      directory: { queue },
    });
    await iios2.listen({ host: "127.0.0.1", port: 0 });
    const base2 = `http://127.0.0.1:${(iios2.server.address() as AddressInfo).port}`;
    const MB: Record<string, unknown> = {
      "/v2p3/auth/permissions": { permissions: { teachers: ["index"] } },
      "/v2p3/school": { school: { name: "SNA" } },
      "/v2p3/teachers": {
        teachers: [
          { id: 9, email: "Tara@school.example", first_name: "Tara", last_name: "T" },
          { id: 10, email: "new.teacher@school.example", first_name: "Nam", last_name: "Nguyen" },
          { id: 11, email: "olivia@school.example", first_name: "Olivia", last_name: "O" },
          { id: 12, email: "support@managebac.com", first_name: "MB", last_name: "Bot" },
          // MB-2i: staff who teach no class (ManageBac files them as teachers too)
          { id: 13, email: "office@school.example", first_name: "Lan", last_name: "Office" },
          { id: 14, email: "library@school.example", first_name: "Bao", last_name: "Library" },
          { id: 15, email: "former@school.example", first_name: "Cuong", last_name: "Former" },
        ],
        meta: { total_pages: 1 },
      },
      "/v2p3/classes": {
        classes: [
          {
            id: 201,
            name: "MYP 1 Mathematics",
            program_code: "myp",
            grade_number: 7,
            subject_id: 1001,
            start_term_id: 712,
            end_term_id: 712,
            teachers: [
              { teacher_id: 10, show_on_reports: false },
              { teacher_id: 9, show_on_reports: true },
              { teacher_id: 11 },
            ],
          },
          // its subject id is not in the per-programme list, but the school list names it "Mathematics"
          {
            id: 204,
            name: "MYP 1 Maths B",
            program_code: "myp",
            grade_number: 7,
            subject_id: 5005,
            start_term_id: 712,
            end_term_id: 712,
            teachers: [{ teacher_id: 9 }],
          },
          {
            id: 205,
            name: "MYP 1 Mystery",
            program_code: "myp",
            grade_number: 7,
            subject_id: 5006,
            start_term_id: 712,
            end_term_id: 712,
            teachers: [],
          },
          {
            id: 202,
            name: "Advisory",
            program_code: "myp",
            grade_number: 7,
            subject_id: null,
            teachers: [],
          },
          {
            id: 203,
            name: "Old class",
            program_code: "myp",
            grade_number: 7,
            subject_id: 1001,
            start_term_id: 5,
            end_term_id: 5,
            teachers: [],
          },
        ],
        meta: { total_pages: 1 },
      },
      "/v2p3/year-groups": {
        year_groups: [
          { id: 301, name: "MYP 1A", program_code: "myp", grade_number: 7 },
          {
            id: 302,
            name: "DP Class of 2027",
            program_code: "diploma",
            grade_number: 13,
            grade: "DP 2",
          },
        ],
        meta: { total_pages: 1 },
      },
      "/v2p3/school/subjects": {
        subjects: {
          myp: [
            { id: 5005, name: "Mathematics" },
            { id: 5006, name: "Unknown Subject" },
          ],
        },
      },
      "/v2p3/classes/201/timetable": {
        timetable: {
          academic_years: [
            {
              start_date: "2025-08-01",
              end_date: "2026-06-30",
              slots: [{ day: 2, period: 1, location: "Old", enabled: true }],
            },
            {
              start_date: "2026-08-10",
              end_date: "2027-06-11",
              slots: [
                { day: 1, period: 2, location: "R101", enabled: true },
                { day: 3, period: 5, location: " ", enabled: true },
                { day: 4, period: 4, location: "Lab", enabled: false },
                { day: 6, period: 3, location: "Gym", enabled: true },
                { day: 2, period: 17, location: "Late", enabled: true },
              ],
            },
          ],
        },
      },
      "/v2p3/year-groups/301/advisors": {
        advisors: [
          { teacher_id: 9, roles: ["homeroom"] },
          { teacher_id: 11, roles: ["cas"] },
        ],
      },
    };
    // K12-MB-4: units (with a planner) and a class's tasks
    MB["/v2p3/units"] = {
      units: [
        {
          id: 7001,
          title: "Patterns in nature",
          subject: { id: 1001, name: "Mathematics" },
          grade_number: 7,
          class_ids: [201, 999],
          start_date: "2026-08-24",
          duration_in_weeks: 6,
          updated_at: "2026-10-01T00:00:00Z",
          description: "<p>Number patterns &amp; sequences</p>",
        },
        { id: 7002, title: "Archived one", archived: true, subject: { id: 1001 }, grade_number: 7 },
        { id: 7003, title: "Not imported subject", subject: { id: 4242 }, grade_number: 7 },
      ],
      meta: { total_pages: 1, total_count: 3 },
    };
    MB["/v2p3/units/7001"] = {
      unit: {
        id: 7001,
        statement_of_inquiry: "<p>Patterns help us predict change.</p>",
        guiding_questions: { inquiry_questions: [{ id: 3, question: "What is a pattern?" }] },
        specified_concepts: [{ name: "Relationships" }, { name: "Pattern" }],
        global_contexts: [{ name: "Scientific and technical innovation" }],
        approaches_to_learning: [{ name: "Thinking", atl_details: "<p>Compare strategies</p>" }],
        learner_profiles: [{ name: "Inquirer" }, { name: "Thinker" }],
        criteria: { criteria: [{ criteria: [{ id: 1, name: "A: Knowing and understanding" }] }] },
        teacher_notes_not_read: "kept out",
      },
    };
    // SP-4a: behaviour notes (one for a student OGC has after the import, one for nobody)
    MB["/v2p3/behavior/notes"] = {
      behavior_notes: [
        {
          id: 70001,
          student_id: 9001,
          behavior_type: "Communication to parents",
          incident_time: "2026-12-16T14:55:00+07:00",
          notes: "<p>Email notification sent home</p>",
          next_step: "Parent meeting",
          next_step_date: "2026-12-18",
          visible_to_parents: true,
          visible_to_students: false,
          updated_at: "2026-12-16T08:00:00Z",
        },
        {
          id: 70002,
          student_id: 9001,
          behavior_type: "Acknowledgement and recognition",
          incident_time: "2026-09-29T08:35:00+07:00",
          visible_to_parents: false,
          visible_to_students: true,
        },
        { id: 70003, student_id: 999999, behavior_type: "Participation", created_at: "2026-09-01" },
      ],
      meta: { total_pages: 1 },
    };
    MB["/v2p3/classes/201/tasks"] = {
      tasks: [
        {
          id: 8001,
          name: "Quiz 1",
          assessment_type: { kind: "formative" },
          category: { name: "Quizzes" },
          due_date: "2026-09-10T08:00:00+07:00",
          notes: "<p>Chapter 1</p>",
          enable_dropbox: true,
        },
        { id: 8002, name: "Not published yet", draft: true },
        { id: 8003, name: "Unit test", assessment_type: { kind: "summative" } },
      ],
      meta: { total_pages: 1 },
    };
    const mbCalls: string[] = [];
    let mbDown = false;
    const fakeFetch = (async (url: string) => {
      const path = new URL(url).pathname;
      mbCalls.push(path);
      if (path === "/v2/avatars/123/v5")
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "image/jpeg", "content-length": "4" }),
          arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer,
        };
      if (mbDown && path.endsWith("/timetable"))
        return { ok: false, status: 503, headers: new Headers(), json: async () => ({}) };
      const body = MB[path];
      return {
        ok: body !== undefined,
        status: body === undefined ? 404 : 200,
        headers: new Headers(),
        json: async () => body,
      };
    }) as unknown as typeof fetch;
    const api3 = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: base2, clientSecret: SECRET }),
      now: () => NOW,
      platform: { orgId: PLATFORM, orgName: "OGC Platform" },
      secretsKey: randomBytes(32),
      managebacFetch: fakeFetch,
    });
    await api3.ready();
    try {
      const r = await fetch(`${base2}/v1/dev/grants`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
        body: JSON.stringify({ principalId: "iios-principal-admin-1", orgId: NOVA }),
      });
      const g = ((await r.json()) as { grant: string }).grant;
      const admin = (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
        api3.inject({
          method,
          url,
          headers: {
            authorization: `Bearer ${g}`,
            "x-ogc-org": NOVA,
            ...(method !== "GET" ? { "idempotency-key": key() } : {}),
          },
          ...(body !== undefined ? { payload: body as object } : {}),
        });
      expect(
        (
          await admin("PUT", "/v1/school/managebac", {
            host: "api.managebac.com",
            token: "a-read-only-token-456",
          })
        ).statusCode,
      ).toBe(200);

      const pre = json<{ people: PeoplePlan }>(
        await admin("POST", "/v1/school/managebac/people", { apply: false }),
      ).people;
      expect(pre.teachers).toMatchObject({ matched: 1, invite: 1, staff: [expect.any(String)] });
      expect(pre.classes).toMatchObject({
        create: 3,
        skipped: { noSubject: 1, pastYear: 1, noProgramme: 0 },
        unmatchedSubjects: [],
        // a subject the structure import did not bring is made in the class's programme
        newSubjects: ["Unknown Subject"],
      });
      expect(pre.homerooms.skippedGroups).toEqual([
        { name: "DP Class of 2027", code: "diploma", grade: "DP 2", reason: "no_programme" },
      ]);
      expect(pre.homerooms).toMatchObject({ create: 1, teacher: 1 });
      expect(queue.items).toHaveLength(0); // a preview queues nothing
      // MB-2i: people with no class are listed for the administrator, never invited by the import
      expect(pre.unassigned).toMatchObject({ count: 3, skipped: 0 });
      expect(pre.unassigned!.people!.map((x) => x.mbId)).toEqual(["14", "15", "13"]);

      // run 1: Nam is invited, the class queued with Tara (on reports) as its teacher, the homeroom made
      const one = json<{ people: PeoplePlan }>(
        await admin("POST", "/v1/school/managebac/people", { apply: true }),
      ).people;
      expect(one).toMatchObject({ applied: true, queued: 4, failed: 0, pending: true });
      expect(
        queue.items.map((x) => [
          x.kind,
          x.payload.role ?? x.payload.name,
          x.payload.email ?? x.payload.teacher,
        ]),
      ).toEqual([
        ["add_person", "teacher", "new.teacher@school.example"],
        ["add_class", "MYP 1 Mathematics", TARA],
        ["add_class", "MYP 1 Maths B", TARA],
        ["add_class", "MYP 1 Mystery", undefined],
      ]);
      const hr = (await su.query("select name, teacher_id from k12_homeroom where name = 'MYP 1A'"))
        .rows;
      expect(hr).toEqual([{ name: "MYP 1A", teacher_id: TARA }]);

      // the directory worker applies them (simulated), then run 2 attaches the class
      const nam = queue.items[0]!.payload.id as string;
      const cls = queue.items[1]!.payload.id as string;
      await su.query(
        `insert into teacher (org_id, id, principal_id, name) values ($1, $2, $2, 'Nam Nguyen');
         insert into class (org_id, id, center_id, name, teacher_id) values ($1, $3, (select id from center where org_id = $1 order by name limit 1), 'MYP 1 Mathematics', $4)`.replace(
          /\$(\d)/g,
          (_, n) => ["", `'${NOVA}'`, `'${nam}'`, `'${cls}'`, `'${TARA}'`][Number(n)]!,
        ),
      );
      const two = json<{ people: PeoplePlan }>(
        await admin("POST", "/v1/school/managebac/people", { apply: true }),
      ).people;
      expect(two.teachers).toMatchObject({ linked: 2, invite: 0 });
      expect(two.classes).toMatchObject({ linked: 1, create: 0, attach: 1, coTeachers: 1 });
      expect(two.homerooms).toMatchObject({ create: 0, linked: 1 });
      const k = (
        await su.query(
          `select k.year_id, g.label as grade from k12_class k join k12_grade g on g.id = k.grade_id
            where k.class_id = $1`,
          [cls],
        )
      ).rows[0];
      // ManageBac grade_number 7 is Grade 6
      expect(k).toMatchObject({ grade: "MYP 1 (Grade 6)" });
      expect(
        (
          await su.query(
            "select g.label from k12_homeroom h join k12_grade g on g.id = h.grade_id where h.name = 'MYP 1A'",
          )
        ).rows,
      ).toEqual([{ label: "MYP 1 (Grade 6)" }]);
      expect(
        (
          await su.query("select id from k12_year where id = $1 and programme_id = $2", [
            k.year_id,
            myp,
          ])
        ).rows,
      ).toHaveLength(1);
      expect(
        (
          await su.query("select teacher_id, role from k12_class_teacher where class_id = $1", [
            cls,
          ])
        ).rows,
      ).toEqual([{ teacher_id: nam, role: "co_teacher" }]);
      // a class and a homeroom put one grade too high (the first SNA import) are moved back
      await su.query(
        `update k12_class set grade_id = (select id from k12_grade where programme_id = $2 and number = 7) where class_id = $1`,
        [cls, myp],
      );
      await su.query(
        `update k12_homeroom set grade_id = (select id from k12_grade where programme_id = $1 and number = 7) where name = 'MYP 1A'`,
        [myp],
      );
      const fix = json<{ people: PeoplePlan }>(
        await admin("POST", "/v1/school/managebac/people", { apply: true }),
      ).people;
      expect(fix.classes.regrade).toBe(1);
      expect(fix.homerooms.regrade).toBe(1);
      expect(
        (
          await su.query(
            "select g.number from k12_class k join k12_grade g on g.id = k.grade_id where k.class_id = $1",
            [cls],
          )
        ).rows,
      ).toEqual([{ number: 6 }]);
      // nothing twice
      const three = json<{ people: PeoplePlan }>(
        await admin("POST", "/v1/school/managebac/people", { apply: true }),
      ).people;
      expect(three).toMatchObject({
        queued: 0,
        classes: { attach: 0, coTeachers: 0, create: 0 },
        homerooms: { create: 0 },
      });
      // the stored result keeps the count, not the people
      expect(
        (await su.query("select last_people->'unassigned' u from k12_mb_connection")).rows[0].u,
      ).toEqual({ count: 3, skipped: 0 });
      // MB-2i: the administrator chooses: staff (Basic), teacher, skip
      expect(
        (
          await (
            await as(SAM)
          )("POST", "/v1/school/managebac/unassigned", {
            choices: [{ mbId: "13", as: "staff" }],
          })
        ).statusCode,
      ).toBe(403);
      const queuedBefore = queue.items.length;
      const un = json<{ ok: boolean; staff: number; teachers: number; skipped: number }>(
        await admin("POST", "/v1/school/managebac/unassigned", {
          choices: [
            { mbId: "13", as: "staff" },
            { mbId: "14", as: "teacher" },
            { mbId: "15", as: "skip" },
          ],
        }),
      );
      expect(un).toMatchObject({ ok: true, staff: 1, teachers: 1, skipped: 1, failed: 0 });
      const added = queue.items.slice(queuedBefore);
      expect(added.map((x) => [x.payload.role, x.payload.email, x.payload.policy])).toEqual([
        ["staff", "office@school.example", { name: "Basic (no staff access)", rules: [] }],
        ["teacher", "library@school.example", undefined],
      ]);
      expect(added[0]!.payload.center).toBeTruthy();
      expect(
        (
          await su.query("select roles from staff_access where principal_id = $1", [
            added[0]!.payload.id,
          ])
        ).rows,
      ).toEqual([{ roles: [] }]);
      const afterChoice = json<{ people: PeoplePlan }>(
        await admin("POST", "/v1/school/managebac/people", { apply: false }),
      ).people;
      expect(afterChoice.unassigned).toMatchObject({ count: 0, skipped: 1 });
      await su.query("delete from staff_access where principal_id = $1", [added[0]!.payload.id]);
      // MB-2b: the class timetable, into a "ManageBac" timetable of the year (MYP has no bell schedule yet)
      const tt = json<{ timetable: TimetableImportResult }>(
        await admin("POST", "/v1/school/managebac/timetable", { offset: 0 }),
      ).timetable;
      expect(tt).toMatchObject({
        done: 1,
        total: 1,
        next: null,
        slots: 3,
        noSlots: 0,
        skippedYears: [],
      });
      expect(tt.placeholders).toHaveLength(1);
      // MYP counts periods from 0: API period n is period n - 1 on screen (no attendance answer → the MYP default)
      expect(tt.offsets).toEqual([{ programme: expect.any(String), offset: -1 }]);
      expect(tt.missingPeriods).toEqual([{ programme: expect.any(String), periods: [16] }]);
      const slots = (
        await su.query(
          `select s.day, p.label, s.room, t.label as tt, t.weekdays from k12_slot s join k12_period p on p.id = s.period_id
             join k12_timetable t on t.id = s.timetable_id where s.class_id = $1 order by s.day`,
          [cls],
        )
      ).rows;
      expect(slots).toEqual([
        { day: 1, label: "Tiết 1", room: "R101", tt: "ManageBac", weekdays: [1, 2, 3, 4, 5, 6] },
        { day: 3, label: "Tiết 4", room: null, tt: "ManageBac", weekdays: [1, 2, 3, 4, 5, 6] },
        { day: 6, label: "Tiết 2", room: "Gym", tt: "ManageBac", weekdays: [1, 2, 3, 4, 5, 6] },
      ]);
      // again: replaced, not doubled; no session is generated
      await admin("POST", "/v1/school/managebac/timetable", { offset: 0 });
      expect(
        (await su.query("select count(*)::int n from k12_slot where class_id = $1", [cls])).rows[0]
          .n,
      ).toBe(3);
      expect(
        (await su.query("select count(*)::int n from session where class_id = $1", [cls])).rows[0]
          .n,
      ).toBe(0);

      // MB-2f: once the bell schedule numbers its breaks, the numbering that fits it wins
      await su.query(
        `update k12_period set kind = 'break', label = label || ' (Break)'
          where programme_id = $1 and label in ('Tiết 1', 'Tiết 4')`,
        [myp],
      );
      const fit = json<{ timetable: TimetableImportResult }>(
        await admin("POST", "/v1/school/managebac/timetable", { offset: 0 }),
      ).timetable;
      expect(fit.offsets).toEqual([{ programme: expect.any(String), offset: 0 }]);
      expect(fit.missingPeriods).toEqual([{ programme: expect.any(String), periods: [17] }]);
      expect(
        (
          await su.query(
            `select s.day, p.label from k12_slot s join k12_period p on p.id = s.period_id
              where s.class_id = $1 order by s.day`,
            [cls],
          )
        ).rows,
      ).toEqual([
        { day: 1, label: "Tiết 2" },
        { day: 3, label: "Tiết 5" },
        { day: 6, label: "Tiết 3" },
      ]);

      // MB-2g: ManageBac failing a class's timetable leaves its slots; all failing is a 502
      mbDown = true;
      const down = await admin("POST", "/v1/school/managebac/timetable", { offset: 0 });
      expect(down.statusCode).toBe(502);
      expect(json<{ reason: string }>(down).reason).toBe("managebac_unreachable");
      expect(
        (await su.query("select count(*)::int n from k12_slot where class_id = $1", [cls])).rows[0]
          .n,
      ).toBe(3);
      mbDown = false;

      // MB-3a: the org admin records the signed student data privacy agreement
      expect(json<{ dpa: unknown }>(await admin("GET", "/v1/school/managebac")).dpa).toBeNull();
      const dpa = {
        signedOn: "2026-12-20",
        version: "SDPA-VN v1",
        reference: "HD-01/2026",
        signatory: "Principal",
      };
      expect(
        (await admin("POST", "/v1/school/managebac/dpa", { ...dpa, version: "" })).statusCode,
      ).toBe(400);
      expect(
        json<{ reason: string }>(
          await admin("POST", "/v1/school/managebac/dpa", { ...dpa, signedOn: "2099-01-01" }),
        ).reason,
      ).toBe("dpa_future");
      expect((await (await as(SAM))("POST", "/v1/school/managebac/dpa", dpa)).statusCode).toBe(403);
      // MB-3b: nothing about students before the agreement is recorded
      const nd = await admin("POST", "/v1/school/managebac/students/read", { next: null });
      expect(json<{ reason: string }>(nd).reason).toBe("no_dpa");
      expect((await admin("POST", "/v1/school/managebac/dpa", dpa)).statusCode).toBe(200);
      expect(json<{ dpa: unknown }>(await admin("GET", "/v1/school/managebac")).dpa).toMatchObject({
        signedOn: "2026-12-20",
        version: "SDPA-VN v1",
      });
      // MB-3b: read students, parents and class places (synthetic), then preview
      Object.assign(MB, {
        "/v2p3/students": {
          students: [
            {
              id: 901,
              first_name: "An",
              last_name: "Le",
              email: "an.le@student.example",
              birthday: "2014-10-24",
              gender: "Male",
              student_id: "S-1",
              program: "myp",
              class_grade_number: 7,
            },
            { id: 902, first_name: "Old", last_name: "Gone", archived: true },
          ],
          meta: { total_pages: 1 },
        },
        "/v2p3/parents": {
          parents: [
            {
              id: 951,
              first_name: "Binh",
              last_name: "Le",
              email: "binh.le@example.com",
              children: [{ id: 901, relationship: { name: "Mother" } }],
            },
          ],
          meta: { total_pages: 1 },
        },
        "/v2p3/memberships": {
          memberships: [
            { class_id: 201, user_id: 901, role: "Student" },
            { class_id: 201, user_id: 9, role: "Teacher" },
          ],
          meta: { total_pages: 1 },
        },
      });
      const rd = json<{ read: { next: unknown; counts: Record<string, number> } }>(
        await admin("POST", "/v1/school/managebac/students/read", { next: null }),
      ).read;
      expect(rd).toMatchObject({ next: null, counts: { students: 1, parents: 1, memberships: 1 } });
      const sp = json<{ students: StudentsPlan }>(
        await admin("POST", "/v1/school/managebac/students", { apply: false }),
      ).students;
      expect(sp.applied).toBe(false);
      expect(sp.read.students).toBe(1);
      expect(sp.students.create + sp.students.skipped.reduce((n, x) => n + x.n, 0)).toBe(1);
      expect(mbCalls.filter((x) => /students|parents|memberships/.test(x))).toHaveLength(3);
      await su.query("delete from k12_mb_stage");
      // MB-3c: a student's photo — staff only, once the basis is recorded, never stored
      const kid = (
        await su.query(`select id from learner where org_id = $1 order by id limit 1`, [NOVA])
      ).rows[0].id as string;
      await su.query(
        `insert into k12_student (org_id, learner_id, status, mb_photo, updated_by, updated_at) values ($1, $2, 'active', '123', 'test', now())
           on conflict (org_id, learner_id) do update set mb_photo = '123', status = 'active'`,
        [NOVA, kid],
      );
      const asIn3 = async (principalId: string) => {
        const r2 = await fetch(`${base2}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId, orgId: NOVA }),
        });
        const g2 = ((await r2.json()) as { grant: string }).grant;
        return (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
          api3.inject({
            method,
            url,
            headers: {
              authorization: `Bearer ${g2}`,
              "x-ogc-org": NOVA,
              ...(method !== "GET" ? { "idempotency-key": key() } : {}),
            },
            ...(body !== undefined ? { payload: body as object } : {}),
          });
      };
      const photo = `/v1/school/students/${kid}/photo`;
      expect((await admin("GET", photo)).statusCode).toBe(404); // no basis yet
      expect(
        (
          await admin("POST", "/v1/school/managebac/photo-basis", {
            source: "Enrolment agreement, photo clause",
          })
        ).statusCode,
      ).toBe(200);
      const got = await admin("GET", photo);
      expect(got.statusCode).toBe(200);
      expect(got.headers["content-type"]).toBe("image/jpeg");
      expect(got.headers["cache-control"]).toContain("no-store");
      expect(
        json<{ photoBasis: unknown }>(await admin("GET", "/v1/school/managebac")).photoBasis,
      ).toMatchObject({
        source: "Enrolment agreement, photo clause",
      });
      const tara = await asIn3(TARA_P);
      expect((await tara("GET", photo)).statusCode).toBe(404); // teachers never
      expect((await admin("PUT", photo, { off: true })).statusCode).toBe(200);
      expect((await admin("GET", photo)).statusCode).toBe(404); // turned off
      await admin("PUT", photo, { off: false });
      expect(
        (
          await su.query(
            `select count(*)::int n from audit_event where resource->>'step' = 'photo'`,
          )
        ).rows[0].n,
      ).toBe(2);
      // MB-3c: a parent's number — masked on Members; full to staff on request (audited), not to a teacher
      await su.query(
        `insert into k12_guardian_phone (org_id, guardian, phone, updated_at) values ($1, 'gdn-test', '+84384601670', now())`,
        [NOVA],
      );
      expect(
        json<{ ok: boolean; phone: string }>(
          await admin("POST", "/v1/school/guardians/gdn-test/phone", {}),
        ),
      ).toEqual({
        ok: true,
        phone: "+84384601670",
      });
      expect((await tara("POST", "/v1/school/guardians/gdn-test/phone", {})).statusCode).toBe(403);
      expect((await admin("POST", "/v1/school/guardians/nobody/phone", {})).statusCode).toBe(404);
      expect(
        (await su.query(`select count(*)::int n from audit_event where action = 'phone:reveal'`))
          .rows[0].n,
      ).toBe(1);

      // MB-sync: the school's admin turns the nightly sync on; one run as the system actor
      expect((await admin("PUT", "/v1/school/managebac/sync", { nightly: "yes" })).statusCode).toBe(
        400,
      );
      expect((await admin("PUT", "/v1/school/managebac/sync", { nightly: true })).statusCode).toBe(
        200,
      );
      const synced = await runMbSync(
        {
          app: api3,
          db: t.app,
          iios: httpIiosClient({ baseUrl: base2, clientSecret: SECRET }),
          now: () => NOW,
          pauseMs: 0,
        },
        NOVA,
        "manual",
      );
      expect(synced).toMatchObject({ trigger: "manual", ok: true, finishedAt: expect.any(String) });
      expect(synced!.steps.map((x) => x.step)).toEqual(
        expect.arrayContaining([
          "structure",
          "teachers, classes, homerooms",
          "read students and parents",
          "timetables",
          "sessions",
        ]),
      );
      expect(synced!.steps.find((x) => x.step === "read students and parents")).toMatchObject({
        ok: true,
      });
      // IB-1: the advisors step reads the staged students' advisors
      expect(synced!.steps.find((x) => x.step === "advisors")).toMatchObject({ ok: true });
      const view = json<ManagebacView>(await admin("GET", "/v1/school/managebac"));
      expect(view.sync).toMatchObject({
        nightly: true,
        running: false,
        last: { trigger: "manual" },
      });
      // the sync's calls are audited under the system actor
      expect(
        (
          await su.query(
            "select count(*)::int n from audit_event where principal_id = 'svc-managebac'",
          )
        ).rows[0].n,
      ).toBeGreaterThan(3);
      await su.query("delete from k12_mb_stage");

      // students and parents were read only after the agreement (the read above, then the sync's)
      expect(mbCalls.filter((x) => /students|parents|memberships/.test(x))).toHaveLength(6);
      // staff without org admin cannot run it
      expect(
        (await (await as(SAM))("POST", "/v1/school/managebac/people", { apply: false })).statusCode,
      ).toBe(403);
      // K12-MB-4: units — the list, then the planners; read-only in OGC; coursework per class
      const list = json<{ units: UnitsRead }>(
        await admin("POST", "/v1/school/managebac/units", { next: null }),
      ).units;
      expect(list).toMatchObject({ phase: "detail", seen: 1, skipped: 1, archived: 0 });
      const plans = json<{ units: UnitsRead }>(
        await admin("POST", "/v1/school/managebac/units", { next: list.next }),
      ).units;
      expect(plans).toMatchObject({ phase: "done", next: null, left: 0 });
      const u = (
        await su.query(
          `select u.id, u.course_ref, u.answers, u.extra, u.weeks, u.starts_on::text as starts_on
             from k12_unit u where u.ext_id = '7001'`,
        )
      ).rows[0] as {
        id: string;
        course_ref: string;
        answers: Record<string, unknown>;
        extra: { description: string; more: unknown[] };
        weeks: number;
        starts_on: string;
      };
      expect(u).toMatchObject({ weeks: 6, starts_on: "2026-08-24" });
      expect(u.answers).toMatchObject({
        soi: "Patterns help us predict change.",
        questions: "What is a pattern?",
        key_concept: ["Relationships"],
        related: "Pattern",
        global_context: ["Scientific and technical innovation"],
        atl_skills: ["Thinking skills"],
        atl_how: "Compare strategies",
        lp: ["Inquirers", "Thinkers"],
        criteria: "A: Knowing and understanding",
      });
      expect(JSON.stringify(u)).not.toContain("kept out");
      expect(u.extra.description).toBe("Number patterns & sequences");
      // the class of ManageBac class 201 follows the subject's course and uses the unit
      const cls201 = (
        await su.query(
          "select ogc_id from k12_ext where source = 'managebac' and kind = 'class' and ext_id = '201'",
        )
      ).rows[0]?.ogc_id as string;
      expect(
        (await su.query("select course_ref from k12_class_course where class_id = $1", [cls201]))
          .rows[0]?.course_ref,
      ).toBe(u.course_ref);
      const cu = json<CourseUnitsView>(await admin("GET", `/v1/courses/${u.course_ref}/units`));
      expect(cu.units[0]).toMatchObject({
        title: "Patterns in nature",
        source: "managebac",
        startsOn: "2026-08-24",
        planned: true,
      });
      expect(cu.units[0]!.more).toEqual([
        { title: "Description", text: "Number patterns & sequences" },
      ]);
      expect(
        json<{ reason: string }>(
          await admin("POST", `/v1/courses/${u.course_ref}/units/${u.id}`, {
            revision: cu.units[0]!.revision,
            title: "Mine now",
          }),
        ).reason,
      ).toBe("from_managebac");
      expect(
        json<{ reason: string }>(
          await admin("POST", `/v1/courses/${u.course_ref}/units/${u.id}/delete`, {}),
        ).reason,
      ).toBe("from_managebac");
      const cv = json<ClassUnitsView>(await admin("GET", `/v1/classes/${cls201}/units`));
      expect(cv.units).toMatchObject([
        { title: "Patterns in nature", source: "managebac", startsOn: "2026-08-24" },
      ]);
      // a second list, unchanged: the planner is not read again
      const before = mbCalls.filter((x) => x === "/v2p3/units/7001").length;
      const again = json<{ units: UnitsRead }>(
        await admin("POST", "/v1/school/managebac/units", { next: null }),
      ).units;
      expect(again).toMatchObject({ left: 0, archived: 0 });
      expect(mbCalls.filter((x) => x === "/v2p3/units/7001").length).toBe(before);

      // coursework: published tasks only, plain-text notes
      const tk = json<{ tasks: TasksRead }>(
        await admin("POST", "/v1/school/managebac/tasks", { offset: 0 }),
      ).tasks;
      expect(tk.next).toBeNull();
      expect(tk.tasks).toBe(2);
      const tasks = json<ClassTasksView>(await admin("GET", `/v1/classes/${cls201}/tasks`)).tasks;
      expect(tasks).toMatchObject([
        { title: "Quiz 1", kind: "formative", category: "Quizzes", notes: "Chapter 1" },
        { title: "Unit test", kind: "summative", dueAt: null },
      ]);
      expect(
        (
          await su.query("select title, dropbox from k12_task where class_id = $1 order by title", [
            cls201,
          ])
        ).rows,
      ).toEqual([
        { title: "Quiz 1", dropbox: true },
        { title: "Unit test", dropbox: false },
      ]);
      // K12-3a: the gradebook, class × term (MYP and DP answer in two shapes); a learner ManageBac
      // has that OGC does not know is left out; OGC's own results are never overwritten
      const learner = (
        await su.query("select id from learner where org_id = $1 order by id limit 1", [NOVA])
      ).rows[0].id as string;
      await su.query(
        "insert into k12_ext (org_id, source, kind, ext_id, ogc_id) values ($1, 'managebac', 'student', '9001', $2) on conflict do nothing",
        [NOVA, learner],
      );
      MB["/v2p3/classes/201/assessments/term/711/grades"] = {
        students: [
          {
            student: { id: 9001 },
            assignment_grades: [
              {
                task_id: 8001,
                criterion_grades: [
                  { label: "A", score: 5 },
                  { label: "Criterion B", score: null },
                ],
                comment: "<p>Good work</p>",
                updated_at: "2026-09-12T03:00:00Z",
              },
            ],
          },
          { id: 9002, assignments: [{ id: 8003, score: 35, max_points: 40, group_mark: "7" }] },
        ],
        meta: { total_pages: 1 },
      };
      // a task shows in every term holding it (the quarter and its semester): kept once
      MB["/v2p3/classes/201/assessments/term/712/grades"] =
        MB["/v2p3/classes/201/assessments/term/711/grades"];
      const gr = json<{ grades: GradesRead }>(
        await admin("POST", "/v1/school/managebac/grades", { offset: 0 }),
      ).grades;
      expect(gr).toMatchObject({ next: null, unread: 0 });
      expect(gr.results).toBeGreaterThanOrEqual(1);
      const gb = json<ClassGradebook>(await admin("GET", `/v1/classes/${cls201}/gradebook`));
      expect(gb.preset).toBe("ib_myp");
      expect(gb.learners.map((l) => l.id)).toContain(learner);
      expect(gb.cells).toEqual([
        expect.objectContaining({
          learnerId: learner,
          levels: [{ code: "A", score: 5 }],
          status: "graded",
          comment: "Good work",
          gradedAt: "2026-09-12T03:00:00.000Z",
          source: "managebac",
        }),
      ]);
      expect(gb.lastGradedAt).toBe("2026-09-12T03:00:00.000Z");
      // SP-2a: homeroom attendance from ManageBac — mirrored; OGC's own marks never overwritten
      const hr301 = (
        await su.query(
          "select ogc_id from k12_ext where org_id = $1 and source = 'managebac' and kind = 'homeroom' and ext_id = '301'",
          [NOVA],
        )
      ).rows[0]?.ogc_id as string;
      expect(hr301).toBeTruthy();
      const att = (date: string, students: unknown[]) => {
        MB[`/v2p3/year-groups/301/homeroom/attendance/date/${date}`] = { students };
      };
      att("2026-12-14", [{ id: 9001, attendance: { status: "Present", category: { status: 1 } } }]);
      att("2026-12-15", [
        { id: 9001, attendance: { status: "Absent", note: " Sick ", category: { status: 0 } } },
        { id: 9999, attendance: { status: "Absent", category: { status: 0 } } },
      ]);
      att("2026-12-16", [
        { id: 9001, attendance: { status: "EA", category: { status: 13 } } },
        { id: 9002, attendance: { status: "Present", category: { status: -1 } } },
      ]);
      // a mark the form teacher entered in OGC stays
      await su.query(
        "insert into k12_homeroom_attendance (org_id, homeroom_id, on_date, learner_id, mark, marked_by, marked_at) values ($1, $2, '2026-12-14', $3, 'late', 'teacher', now())",
        [NOVA, hr301, learner],
      );
      const readAtt = async () => {
        let offset: number | null = 0;
        const sum = { marks: 0, removed: 0, skipped: 0, total: 0 };
        while (offset !== null) {
          const a: AttendanceRead = json<{ attendance: AttendanceRead }>(
            await admin("POST", "/v1/school/managebac/attendance", {
              offset,
              from: "2026-12-14",
              to: "2026-12-16",
            }),
          ).attendance;
          sum.marks += a.marks;
          sum.removed += a.removed;
          sum.skipped += a.skipped;
          sum.total = a.total;
          offset = a.next;
        }
        return sum;
      };
      const r1 = await readAtt();
      expect(r1.total).toBeGreaterThanOrEqual(3);
      expect(r1).toMatchObject({ marks: 2, removed: 0, skipped: 1 });
      const marksOf = async () =>
        (
          await su.query(
            "select to_char(on_date, 'YYYY-MM-DD') d, mark, note, source from k12_homeroom_attendance where homeroom_id = $1 and learner_id = $2 order by on_date",
            [hr301, learner],
          )
        ).rows;
      expect(await marksOf()).toEqual([
        { d: "2026-12-14", mark: "late", note: null, source: "ogc" },
        { d: "2026-12-15", mark: "absent", note: "Sick", source: "managebac" },
        { d: "2026-12-16", mark: "excused", note: null, source: "managebac" },
      ]);
      // ManageBac takes a mark back: removed; nothing changed: nothing written
      att("2026-12-16", [{ id: 9001, attendance: { category: { status: -1 } } }]);
      expect(await readAtt()).toMatchObject({ marks: 0, removed: 1 });
      expect((await marksOf()).map((r) => r.d)).toEqual(["2026-12-14", "2026-12-15"]);
      // SP-2b: class (per-period) attendance — the days the class meets, newest first; not taken: not stored
      await su.query(
        "insert into session (org_id, id, class_id, title, at) values ($1, 'ca-s1', $2, 'P1', '2026-12-21T02:00:00Z'), ($1, 'ca-s2', $2, 'P2', '2026-12-22T02:00:00Z')",
        [NOVA, cls201],
      );
      MB["/v2p3/classes/201/attendance/date/2026-12-22"] = {
        timetable: { period_offset: -1 },
        students: [
          {
            id: 9001,
            attendance: {
              "2": { status: "Absent", category: { status: 0 } },
              "3": { category: { status: -1 } },
            },
          },
          { id: 9999, attendance: { "2": { category: { status: 0 } } } },
        ],
      };
      const ca = async (mode: "recent" | "backfill", since?: string) =>
        json<{ classAttendance: ClassAttendanceRead }>(
          await admin("POST", "/v1/school/managebac/class-attendance", {
            mode,
            ...(since ? { since } : {}),
          }),
        ).classAttendance;
      const b1 = await ca("backfill");
      expect(b1).toMatchObject({ mode: "backfill", left: 0, marks: 1, unread: 0 });
      // the days with a session, and the days the timetable gives the class a period
      const readDays = (
        await su.query(
          "select to_char(on_date, 'YYYY-MM-DD') d from k12_mb_class_day where class_id = $1 order by on_date",
          [cls201],
        )
      ).rows.map((r) => r.d as string);
      expect(readDays).toEqual(expect.arrayContaining(["2026-12-21", "2026-12-22"]));
      const slotDays = Number(
        (await su.query("select count(*)::int n from k12_slot where class_id = $1", [cls201]))
          .rows[0].n,
      );
      if (slotDays) expect(readDays.length).toBeGreaterThan(2);
      expect(readDays.length).toBeGreaterThanOrEqual(b1.read);
      expect(await ca("backfill")).toMatchObject({ read: 0, left: 0 });
      const periodRows = async () =>
        (
          await su.query(
            "select to_char(on_date, 'YYYY-MM-DD') d, period, label, mark from k12_mb_class_attendance where class_id = $1 order by on_date, period",
            [cls201],
          )
        ).rows;
      expect(await periodRows()).toEqual([
        { d: "2026-12-22", period: 2, label: "P1", mark: "absent" },
      ]);
      // the last week is read again once a run; ManageBac's change comes in
      MB["/v2p3/classes/201/attendance/date/2026-12-22"] = {
        timetable: { period_offset: -1 },
        students: [{ id: 9001, attendance: { "2": { status: "EA", category: { status: 13 } } } }],
      };
      await su.query("update k12_mb_class_day set read_at = read_at - interval '1 day'");
      const run = "2026-12-22T23:00:00.000Z";
      const reread = await ca("recent", run);
      expect(reread).toMatchObject({ left: 0, marks: 1 });
      expect(reread.read).toBeGreaterThanOrEqual(2);
      expect(await ca("recent", run)).toMatchObject({ read: 0, left: 0 });
      expect((await periodRows())[0]).toMatchObject({ mark: "excused" });
      // the board: the class's gradebook last graded in September is stale
      const qa = json<QaCompliance>(await admin("GET", "/v1/school/qa/compliance"));
      expect(qa.gradebook).toMatchObject({ available: true });
      expect(
        (
          qa.gradebook as { items: { classId: string; status: string; lastGradedAt: string }[] }
        ).items.find((x) => x.classId === cls201),
      ).toMatchObject({ status: "stale", lastGradedAt: "2026-09-12" });
      expect(json<MbUnitsState>(await admin("GET", "/v1/school/managebac/units"))).toMatchObject({
        units: 1,
        left: 0,
        tasks: 2,
        classesWithTasks: 1,
      });
      // a unit ManageBac no longer lists is archived (hidden; its comments kept)
      const keep = MB["/v2p3/units"];
      MB["/v2p3/units"] = { units: [], meta: { total_pages: 1, total_count: 0 } };
      expect(
        json<{ units: UnitsRead }>(
          await admin("POST", "/v1/school/managebac/units", { next: null }),
        ).units.archived,
      ).toBe(1);
      expect(
        json<CourseUnitsView>(await admin("GET", `/v1/courses/${u.course_ref}/units`)).units,
      ).toEqual([]);
      MB["/v2p3/units"] = keep;
      // the night sync reads units and coursework too
      const night = await runMbSync(
        {
          app: api3,
          db: t.app,
          iios: httpIiosClient({ baseUrl: base2, clientSecret: SECRET }),
          now: () => NOW,
          pauseMs: 0,
        },
        NOVA,
        "manual",
      );
      expect(night!.steps.find((x) => x.step === "units")).toMatchObject({ ok: true });
      expect(night!.steps.find((x) => x.step === "coursework")).toMatchObject({ ok: true });
      // SP-4a: the night sync reads behaviour notes; the profile groups them
      expect(night!.steps.find((x) => x.step === "behaviour")).toMatchObject({ ok: true });
      const br = json<{ behaviour: BehaviourRead }>(
        await admin("POST", "/v1/school/managebac/behaviour", { page: 1 }),
      ).behaviour;
      expect(br).toMatchObject({ next: null, notes: 2, skipped: 1 });
      const mbLearner = (
        await su.query(
          "select ogc_id from k12_ext where org_id = $1 and kind = 'student' and ext_id = '9001'",
          [NOVA],
        )
      ).rows[0].ogc_id as string;
      const sb = json<StudentBehaviour>(
        await admin("GET", `/v1/student-profile/${mbLearner}/behaviour?range=all`),
      );
      expect(sb.notes.filter((n) => n.source === "managebac")).toMatchObject([
        {
          type: "Communication to parents",
          group: "records",
          details: "Email notification sent home",
          nextStep: "Parent meeting",
          nextStepOn: "2026-12-18",
          followUp: true,
        },
        { type: "Acknowledgement and recognition", group: "recognition" },
      ]);
      expect(sb.followUps).toBeGreaterThanOrEqual(1);
      expect(sb.types.find((x) => x.label === "Communication to parents")).toMatchObject({
        n: 1,
      });
      expect(
        json<CourseUnitsView>(await admin("GET", `/v1/courses/${u.course_ref}/units`)).units,
      ).toHaveLength(1);
    } finally {
      await api3.close();
      await iios2.close();
    }
  });
});

function addDaysTo(d: string, n: number) {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
