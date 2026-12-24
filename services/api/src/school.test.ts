// K12-1 (owner 23/12, OGC-ADR-084): the school model of the K-12 package — only for a school with
// the package; programmes with grades (GDPT subjects preloaded), years with terms, enrolment in
// two programmes, homerooms and advisors, subject classes, year-end promotion run once.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ContentCourse,
  ContentView,
  CoverageView,
  CrosswalkView,
  PromotionPlan,
  SchoolOverview,
  SchoolYearDetail,
  StandardsView,
} from "@ogc/contracts";
import { buildIiosMock, type IiosMockState } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { A2M, BEN, L, LUMEN, NOVA, seedDev, TARA } from "./seed.js";
import { ADMIN_URL, freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "school-test-secret-0123456789abcd";
const NOW = Date.parse("2026-12-23T05:00:00Z");
const PLATFORM = "00000000-0000-4000-8000-0000000000ff";
const SAM = "iios-principal-staff-1";
const TARA_P = "iios-principal-teacher-1";
const LINH_P = "iios-principal-learner-1";
const LUMEN_STAFF = "iios-principal-staff-org2";
let seq = 0;
const key = () => `school-${Date.now()}-${++seq}-abc`;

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
    return (method: "GET" | "POST", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": orgId,
          ...(method !== "GET" ? { "idempotency-key": key() } : {}),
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

  it("an access policy without school:manage leaves staff read-only", async () => {
    state.attachments.set(SAM, "policy-front-desk-d1");
    const sam = await as(SAM);
    expect((await overview(sam)).canManage).toBe(false);
    expect(
      json<{ reason: string }>(await sam("POST", "/v1/school/programmes", { preset: "cambridge" }))
        .reason,
    ).toBe("access_policy");
    state.attachments.clear();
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
});
