// C-4 (owner 21/12): a published course given to single learners, with a due date — staff for
// their centers, a teacher for the learners of their own classes; learners take it in My Learning,
// guardians see it, and the course page shows progress with "overdue".
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ChildCourses, CourseAssignView, MyClassCourse } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "assign-test-secret-0123456789abcd";
const NOW = Date.parse("2026-12-21T05:00:00Z"); // 21/12 in the center
const DAY = 86_400_000;
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const BEN = "iios-principal-teacher-2";
const LINH = "iios-principal-learner-1";
const MAI = "iios-principal-guardian-1";
const REF = "CS-IELTS-W1"; // published, followed by no class

describe.skipIf(!hasPg)("api — courses given to single learners (C-4)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  let now = NOW;
  let seq = 0;

  beforeAll(async () => {
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await api?.close();
    await t?.drop();
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    now = NOW;
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }), now: () => now });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const as = async (principalId: string) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId: NOVA }),
    });
    const g = ((await r.json()) as { grant: string }).grant;
    return (method: "GET" | "POST", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: { authorization: `Bearer ${g}`, "x-ogc-org": NOVA, ...(method !== "GET" ? { "idempotency-key": `asg-${++seq}-key` } : {}) },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  type Call = Awaited<ReturnType<typeof as>>;
  const view = async (c: Call, ref = REF) => (await c("GET", `/v1/courses/${ref}/assignments`)).json() as CourseAssignView;

  it("a teacher gives a course to a learner of their own class; the learner takes it; the guardian sees it", async () => {
    const tara = await as(TARA);
    const v = await view(tara);
    expect(v.canAssign).toBe(true);
    expect(v.today).toBe("2026-12-21");
    expect(v.candidates.map((x) => x.name)).toEqual(["An P.", "Huy D.", "Linh N.", "Minh T.", "Thao V."]);
    const linh = v.candidates.find((x) => x.name === "Linh N.")!;
    const khoa = (await view(await as(SAM))).candidates.find((x) => x.name === "Khoa L.")!; // Ben's class
    expect((await tara("POST", `/v1/courses/${REF}/assignments`, { learnerIds: [khoa.learnerId], dueOn: null })).statusCode).toBe(403);
    expect((await tara("POST", `/v1/courses/${REF}/assignments`, { learnerIds: [linh.learnerId], dueOn: "2026-12-20" })).statusCode).toBe(422);
    const ok = await tara("POST", `/v1/courses/${REF}/assignments`, { learnerIds: [linh.learnerId], dueOn: "2026-12-24" });
    expect(ok.json()).toEqual({ ok: true, added: 1 });
    // again: nothing new
    expect((await tara("POST", `/v1/courses/${REF}/assignments`, { learnerIds: [linh.learnerId], dueOn: null })).json()).toEqual({ ok: true, added: 0 });

    const mine = (await (await as(LINH))("GET", "/v1/me/class-courses")).json() as MyClassCourse[];
    const c = mine.find((x) => x.ref === REF)!;
    expect(c).toMatchObject({ assigned: true, dueOn: "2026-12-24", className: "" });
    const lesson = await (await as(LINH))("GET", `/v1/me/class-courses/${REF}/${c.lessons[0]!.lessonId}`);
    expect(lesson.statusCode).toBe(200);

    const kids = (await (await as(MAI))("GET", "/v1/me/child-courses")).json() as ChildCourses[];
    expect(kids).toHaveLength(1);
    expect(kids[0]!.courses.find((x) => x.ref === REF)).toMatchObject({ assigned: true, dueOn: "2026-12-24" });
    expect((await tara("GET", "/v1/me/child-courses")).statusCode).toBe(403);

    // progress on the course page; "overdue" once the date has passed and it is not finished
    let p = (await view(tara)).progress.find((r) => r.name === "Linh N.")!;
    expect(p).toMatchObject({ via: "Assigned", status: "not_started", dueOn: "2026-12-24", overdue: false });
    now = NOW + 4 * DAY;
    p = (await view(tara)).progress.find((r) => r.name === "Linh N.")!;
    expect(p.overdue).toBe(true);
  });

  it("who may change or revoke it; revoking closes the course again", async () => {
    const tara = await as(TARA);
    const sam = await as(SAM);
    const ben = await as(BEN);
    const linhId = (await view(tara)).candidates.find((x) => x.name === "Linh N.")!.learnerId;
    await tara("POST", `/v1/courses/${REF}/assignments`, { learnerIds: [linhId], dueOn: "2026-12-24" });
    const a = (await view(tara)).assignments[0]!;
    expect(a).toMatchObject({ learnerName: "Linh N.", assignedBy: "Tara", mine: true });
    // Ben does not teach Linh: he does not even see it
    expect((await view(ben)).assignments).toEqual([]);
    expect((await ben("POST", `/v1/courses/${REF}/assignments/${a.id}/revoke`, {})).statusCode).toBe(404);
    // staff may change the date
    expect((await sam("POST", `/v1/courses/${REF}/assignments/${a.id}/due`, { dueOn: "2026-12-31" })).statusCode).toBe(200);
    expect((await view(tara)).assignments[0]!.dueOn).toBe("2026-12-31");
    expect((await tara("POST", `/v1/courses/${REF}/assignments/${a.id}/revoke`, {})).statusCode).toBe(200);
    expect((await (await as(LINH))("GET", "/v1/me/class-courses")).json().some((x: MyClassCourse) => x.ref === REF)).toBe(false);
    // a course with no published version cannot be given
    const draft = (await (await sam("POST", "/v1/courses", { title: "Brand new", level: "A1" })).json()).ref as string;
    expect((await sam("POST", `/v1/courses/${draft}/assignments`, { learnerIds: [linhId], dueOn: null })).statusCode).toBe(409);
    expect((await (await as(LINH))("GET", `/v1/courses/${REF}/assignments`)).statusCode).toBe(403);
  });

  it("a class course given to a learner too keeps the class and adds the date", async () => {
    const tara = await as(TARA);
    const linhId = (await view(tara, "CS-A2-EVERYDAY")).candidates.find((x) => x.name === "Linh N.")!.learnerId;
    await tara("POST", "/v1/courses/CS-A2-EVERYDAY/assignments", { learnerIds: [linhId], dueOn: "2026-12-28" });
    const c = ((await (await as(LINH))("GET", "/v1/me/class-courses")).json() as MyClassCourse[]).find((x) => x.ref === "CS-A2-EVERYDAY")!;
    expect(c).toMatchObject({ className: "A2 Morning — Mon/Wed", assigned: true, dueOn: "2026-12-28" });
    const p = (await view(tara, "CS-A2-EVERYDAY")).progress.find((r) => r.name === "Linh N.")!;
    expect(p.via).toBe("Class: A2 Morning — Mon/Wed · Assigned");
  });
});
