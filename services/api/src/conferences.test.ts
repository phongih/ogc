// PTC-1 (owner 02/01/2027): parent–teacher conferences — slots around the teachers' lessons, a
// verified guardian books their child's teachers, the front desk and the teacher; check-in, notes
// shared with the family; learners see nothing.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  ConferenceDetail,
  ConferenceEligible,
  ConferencesOverview,
  FamilyConferences,
} from "@ogc/contracts";
import { buildIiosMock, type IiosMockState } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { slotGrid } from "./domains/conferences.js";
import { layout, runConferenceMail } from "./conferenceMail.js";
import { connect } from "./db.js";
import { A2E, A2M, BEN, L, NOVA, seedDev, TARA } from "./seed.js";
import { ADMIN_URL, freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "conf-test-secret-0123456789abcdef";
vi.setConfig({ testTimeout: 30_000 });
// Tue 05/01/2027 09:00 in Vietnam
const NOW = Date.parse("2027-01-05T02:00:00Z");
const PLATFORM = "00000000-0000-4000-8000-0000000000ff";
const ADMIN = "iios-principal-admin-1";
const SAM = "iios-principal-staff-1";
const TARA_P = "iios-principal-teacher-1";
const BEN_P = "iios-principal-teacher-2";
const MAI = "iios-principal-guardian-1";
const LINH_P = "iios-principal-learner-1";
const PROG = "5d7c0f1e-0000-4000-8000-000000000001";
const YEAR = "5d7c0f1e-0000-4000-8000-000000000002";
const GRADE = "5d7c0f1e-0000-4000-8000-000000000003";
const SUBJ = "5d7c0f1e-0000-4000-8000-000000000004";
const HR7A = "5d7c0f1e-0000-4000-8000-000000000005";
// 20/01/2027 08:00–10:00 in Vietnam
const W = { start: "2027-01-20T01:00:00.000Z", end: "2027-01-20T03:00:00.000Z" };
let seq = 0;
const key = () => `conf-${Date.now()}-${++seq}-abc`;

describe("slot grid", () => {
  it("slots of the given length with a buffer between, none past a window's end", () => {
    const g = slotGrid([W], 15, 5).map(([s]) => new Date(s).toISOString().slice(11, 16));
    expect(g).toEqual(["01:00", "01:20", "01:40", "02:00", "02:20", "02:40"]);
    expect(slotGrid([W], 60, 0)).toHaveLength(2);
    expect(slotGrid([{ start: W.start, end: "2027-01-20T01:10:00.000Z" }], 15, 0)).toEqual([]);
  });
});

describe.skipIf(!hasPg)("parent–teacher conferences — API (PTC-1)", () => {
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
    // a K-12 school: one programme, this year; Tara teaches English to Linh (L1), L2, L3; Ben
    // teaches L6, L7 and is 7A's homeroom teacher (L1, L2). Mai is Linh's (and, here, L6's) parent.
    await su.query(
      `INSERT INTO org_package (org_id, customer_org, packages, updated_by, updated_at) VALUES ('${PLATFORM}', '${NOVA}', '{language_school,k12}', 'test', now())`,
    );
    await su.query(
      `insert into k12_programme (org_id, id, preset, name, created_by, created_at) values ($1, $2, 'ib_myp', 'MYP', 'test', now())`,
      [NOVA, PROG],
    );
    await su.query(
      `insert into k12_grade (org_id, id, programme_id, number, label) values ($1, $2, $3, 7, 'Grade 7')`,
      [NOVA, GRADE, PROG],
    );
    await su.query(
      `insert into k12_year (org_id, id, programme_id, label, starts_on, ends_on, is_current, created_by, created_at)
       values ($1, $2, $3, '2026-2027', '2026-08-01', '2027-06-30', true, 'test', now())`,
      [NOVA, YEAR, PROG],
    );
    await su.query(
      `insert into k12_subject (org_id, id, programme_id, name) values ($1, $2, $3, 'English')`,
      [NOVA, SUBJ, PROG],
    );
    for (const cls of [A2M, A2E])
      await su.query(
        `insert into k12_class (org_id, class_id, year_id, subject_id, grade_id) values ($1, $2, $3, $4, $5)`,
        [NOVA, cls, YEAR, SUBJ, GRADE],
      );
    for (const n of [1, 2, 3, 6, 7])
      await su.query(
        `insert into k12_enrolment (org_id, learner_id, year_id, grade_id, created_by, created_at) values ($1, $2, $3, $4, 'test', now())`,
        [NOVA, L(n), YEAR, GRADE],
      );
    await su.query(
      `insert into k12_homeroom (org_id, id, year_id, grade_id, name, teacher_id) values ($1, $2, $3, $4, '7A', $5)`,
      [NOVA, HR7A, YEAR, GRADE, BEN],
    );
    for (const n of [1, 2])
      await su.query(
        `insert into k12_homeroom_member (org_id, year_id, learner_id, homeroom_id) values ($1, $2, $3, $4)`,
        [NOVA, YEAR, L(n), HR7A],
      );
    await su.query(
      `insert into guardian_link (org_id, guardian_principal_id, learner_id, guardian_name) values ($1, $2, $3, 'Mai (Guardian)')`,
      [NOVA, MAI, L(6)],
    );
    // Tara teaches a lesson 08:30–09:15 on the day
    await su.query(
      `insert into session (org_id, id, class_id, title, at) values ($1, 'conf-lesson', $2, 'English', '2027-01-20T01:30:00Z')`,
      [NOVA, A2M],
    );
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
  const json = <T>(r: { json: () => unknown }) => r.json() as T;
  const reason = (r: { json: () => unknown }) => (r.json() as { reason?: string }).reason;
  const settings = {
    name: "PTC Semester 1",
    kind: "parent_teacher",
    programmeIds: [PROG],
    windows: [W],
    slotMin: 15,
    bufferMin: 5,
    opensAt: "2027-01-04T00:00:00.000Z",
    closesAt: "2027-01-19T10:00:00.000Z",
    maxPerLearner: 3,
    respectTimetable: true,
    note: "Please come 5 minutes early.",
  };

  it("a conference from opening to the notes the family reads", async () => {
    const admin = await as(ADMIN);
    const tara = await as(TARA_P);
    const ben = await as(BEN_P);
    const mai = await as(MAI);
    const linh = await as(LINH_P);

    // learners see nothing; a teacher cannot open a conference
    expect((await linh("GET", "/v1/conferences")).statusCode).toBe(404);
    expect((await linh("GET", "/v1/conferences/family")).statusCode).toBe(404);
    expect(reason(await tara("POST", "/v1/conferences", settings))).toBe("not_allowed");
    expect(
      reason(
        await admin("POST", "/v1/conferences", {
          ...settings,
          windows: [W, { start: "2027-01-20T02:00:00.000Z", end: "2027-01-20T04:00:00.000Z" }],
        }),
      ),
    ).toBe("windows_overlap");
    const id = json<{ id: string }>(await admin("POST", "/v1/conferences", settings)).id;
    expect(json<ConferencesOverview>(await admin("GET", "/v1/conferences"))).toMatchObject({
      canCreate: true,
      conferences: [{ id, state: "draft", teachers: 0, slots: 0 }],
    });
    // a teacher who does not take part does not see it
    expect(json<ConferencesOverview>(await tara("GET", "/v1/conferences")).conferences).toEqual([]);
    expect((await tara("GET", `/v1/conferences/${id}`)).statusCode).toBe(404);

    // teachers: the candidates are the invited learners' teachers
    let d = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
    expect(
      d.candidates
        .slice(0, 2)
        .map((c) => c.id)
        .sort(),
    ).toEqual([BEN, TARA].sort());
    expect(reason(await admin("POST", `/v1/conferences/${id}/state`, { state: "open" }))).toBe(
      "no_slots",
    );
    expect(
      (await admin("POST", `/v1/conferences/${id}/teachers`, { add: [TARA, BEN] })).statusCode,
    ).toBe(200);
    const gen = json<{ created: number; busy: number }>(
      await admin("POST", `/v1/conferences/${id}/generate`, {}),
    );
    // Ben 6 slots; Tara's lesson 08:30–09:15 takes 3 of hers
    expect(gen).toMatchObject({ created: 9, busy: 3 });
    expect(
      json<{ created: number }>(await admin("POST", `/v1/conferences/${id}/generate`, {})).created,
    ).toBe(0);
    d = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
    const taraSlots = d.slots.filter((s) => s.teacherId === TARA);
    expect(taraSlots.map((s) => s.start.slice(11, 16))).toEqual(["01:00", "02:20", "02:40"]);
    const benSlots = d.slots.filter((s) => s.teacherId === BEN);
    // the teacher sets their room and online link; only https
    expect(
      reason(
        await tara("POST", `/v1/conferences/${id}/teachers/${TARA}`, {
          room: "P.201",
          meetingUrl: "http://meet.example/x",
        }),
      ),
    ).toBe("invalid");
    expect(
      (
        await tara("POST", `/v1/conferences/${id}/teachers/${TARA}`, {
          room: "P.201",
          meetingUrl: "https://meet.example/tara",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      reason(
        await tara("POST", `/v1/conferences/${id}/teachers/${BEN}`, {
          room: "X",
          meetingUrl: null,
        }),
      ),
    ).toBe("not_allowed");
    // the teacher sees only their own slots
    const dt = json<ConferenceDetail>(await tara("GET", `/v1/conferences/${id}`));
    expect(dt.access).toEqual({ manage: false, desk: false, teacherId: TARA });
    expect(dt.slots.every((s) => s.teacherId === TARA)).toBe(true);
    expect(dt.analytics).toBeNull();

    // not open yet: the family sees nothing to book
    expect(json<FamilyConferences>(await mai("GET", "/v1/conferences/family")).conferences).toEqual(
      [],
    );
    expect((await admin("POST", `/v1/conferences/${id}/state`, { state: "open" })).statusCode).toBe(
      200,
    );
    const fam = json<FamilyConferences>(await mai("GET", "/v1/conferences/family"));
    const c0 = fam.conferences[0]!;
    expect(c0).toMatchObject({ id, bookable: true, note: "Please come 5 minutes early." });
    // Linh: Tara (English) and Ben (homeroom 7A); L6: Ben (English)
    const linhKid = c0.children.find((k) => k.learnerId === L(1))!;
    expect(linhKid.teachers.map((x) => [x.name, x.what, x.online])).toEqual([
      ["Ben", "Homeroom 7A", false],
      ["Tara", "English", true],
    ]);
    expect(linhKid.teachers.find((x) => x.teacherId === TARA)!.free).toHaveLength(3);
    expect(c0.children.find((k) => k.learnerId === L(6))!.teachers.map((x) => x.name)).toEqual([
      "Ben",
    ]);

    // booking: only their own child, only the child's teacher, online only with a link
    const book = (c: Awaited<ReturnType<typeof as>>, b: object) =>
      c("POST", `/v1/conferences/${id}/book`, { mode: "in_person", ...b });
    expect((await book(mai, { slotId: taraSlots[0]!.id, learnerId: L(2) })).statusCode).toBe(404);
    expect(reason(await book(mai, { slotId: taraSlots[0]!.id, learnerId: L(6) }))).toBe(
      "not_a_teacher_of_learner",
    );
    expect(
      reason(await book(mai, { slotId: benSlots[0]!.id, learnerId: L(1), mode: "online" })),
    ).toBe("no_online");
    const b1 = json<{ id: string }>(
      await book(mai, {
        slotId: taraSlots[0]!.id,
        learnerId: L(1),
        mode: "online",
        question: "How is her writing?",
        channel: "miniapp",
      }),
    ).id;
    expect(reason(await book(mai, { slotId: taraSlots[1]!.id, learnerId: L(1) }))).toBe(
      "already_booked",
    );
    // the slot is taken; a sibling's booking may not overlap (Ben 01:00 with L6 clashes)
    expect(reason(await book(ben, { slotId: taraSlots[0]!.id, learnerId: L(2) }))).toBe(
      "not_allowed",
    );
    expect(reason(await book(mai, { slotId: benSlots[0]!.id, learnerId: L(6) }))).toBe("overlap");
    const b2 = json<{ id: string }>(
      await book(mai, { slotId: benSlots[1]!.id, learnerId: L(6) }),
    ).id;
    // the front desk (a narrowed staff member, no school:manage) books for L2's family
    state.attachments.set(SAM, "policy-front-desk-d1");
    let b3 = "";
    try {
      const desk = await as(SAM);
      const dd = json<ConferenceDetail>(await desk("GET", `/v1/conferences/${id}`));
      expect(dd.access).toMatchObject({ manage: false, desk: true });
      const seen = dd.slots.find((s) => s.id === taraSlots[0]!.id)!.booking!;
      // names and times only: no question, no link, no notes
      expect(seen).toMatchObject({
        learnerName: expect.any(String),
        question: null,
        meetingUrl: null,
        entries: null,
      });
      const el = json<ConferenceEligible[]>(
        await desk("GET", `/v1/conferences/${id}/eligible?teacher=${BEN}`),
      );
      expect(el.find((e) => e.learnerId === L(1))).toMatchObject({ homeroom: "7A", booked: false });
      expect(el.find((e) => e.learnerId === L(6))).toMatchObject({ booked: true });
      b3 = json<{ id: string }>(await book(desk, { slotId: benSlots[2]!.id, learnerId: L(2) })).id;
      expect(
        (await desk("POST", `/v1/conferences/bookings/${b3}`, { action: "check_in" })).statusCode,
      ).toBe(200);
      expect(
        reason(await desk("POST", `/v1/conferences/bookings/${b3}`, { action: "complete" })),
      ).toBe("not_allowed");
      expect(
        reason(
          await desk("POST", `/v1/conferences/bookings/${b3}/entries`, {
            kind: "note",
            body: "x",
            shared: false,
          }),
        ),
      ).toBe("not_found");
      expect(reason(await desk("POST", `/v1/conferences/${id}/generate`, {}))).toBe("not_allowed");
    } finally {
      state.attachments.clear();
    }

    // the family's bookings: the link for their online booking; scope is locked now
    let mine = json<FamilyConferences>(await mai("GET", "/v1/conferences/family")).bookings;
    expect(mine.map((b) => [b.id, b.teacherName, b.mode, b.meetingUrl, b.canCancel])).toEqual([
      [b1, "Tara", "online", "https://meet.example/tara", true],
      [b2, "Ben", "in_person", null, true],
    ]);
    expect(reason(await admin("POST", `/v1/conferences/${id}`, { ...settings, slotMin: 20 }))).toBe(
      "locked",
    );
    expect(
      (await admin("POST", `/v1/conferences/${id}`, { ...settings, name: "PTC S1 (Jan)" }))
        .statusCode,
    ).toBe(200);
    // a booked slot cannot be blocked
    expect(
      reason(await tara("POST", `/v1/conferences/slots/${taraSlots[0]!.id}`, { action: "block" })),
    ).toBe("booked");
    expect(
      (
        await tara("POST", `/v1/conferences/slots/${taraSlots[2]!.id}`, {
          action: "block",
          reason: "Meeting",
        })
      ).statusCode,
    ).toBe(200);

    // the family cancels L6's booking; they do nothing else to a booking
    expect(
      (await mai("POST", `/v1/conferences/bookings/${b2}`, { action: "cancel" })).statusCode,
    ).toBe(200);
    expect(
      reason(await mai("POST", `/v1/conferences/bookings/${b1}`, { action: "check_in" })),
    ).toBe("not_allowed");

    // the teacher: check in, notes (one shared), an action for the family, complete, send
    expect(
      (await tara("POST", `/v1/conferences/bookings/${b1}`, { action: "check_in" })).statusCode,
    ).toBe(200);
    const n1 = json<{ id: string }>(
      await tara("POST", `/v1/conferences/bookings/${b1}/entries`, {
        kind: "note",
        body: "Strong ideas; paragraphing needs work.",
        shared: true,
      }),
    ).id;
    await tara("POST", `/v1/conferences/bookings/${b1}/entries`, {
      kind: "note",
      body: "Private: check the reading plan with the coordinator.",
      shared: false,
    });
    const a1 = json<{ id: string }>(
      await tara("POST", `/v1/conferences/bookings/${b1}/entries`, {
        kind: "action",
        body: "Read 20 minutes each evening",
        shared: true,
        owner: "family",
        dueOn: "2027-02-20",
      }),
    ).id;
    expect(
      reason(
        await ben("POST", `/v1/conferences/bookings/${b1}/entries`, {
          kind: "note",
          body: "x",
          shared: false,
        }),
      ),
    ).toBe("not_found");
    expect(reason(await ben("POST", `/v1/conferences/entries/${n1}`, { hide: true }))).toBe(
      "not_found",
    );
    expect(
      (await tara("POST", `/v1/conferences/bookings/${b1}`, { action: "complete" })).statusCode,
    ).toBe(200);
    // nothing reaches the family before the teacher sends it
    mine = json<FamilyConferences>(await mai("GET", "/v1/conferences/family")).bookings;
    expect(mine.find((b) => b.id === b1)).toMatchObject({
      state: "completed",
      entries: [],
      canCancel: false,
    });
    expect((await tara("POST", `/v1/conferences/bookings/${b1}/share`, {})).statusCode).toBe(200);
    expect((await tara("POST", `/v1/conferences/entries/${a1}`, { done: true })).statusCode).toBe(
      200,
    );
    mine = json<FamilyConferences>(await mai("GET", "/v1/conferences/family")).bookings;
    const shown = mine.find((b) => b.id === b1)!;
    expect(shown.entries!.map((e) => [e.kind, e.body, e.owner, e.dueOn, !!e.doneAt])).toEqual([
      ["note", "Strong ideas; paragraphing needs work.", null, null, false],
      ["action", "Read 20 minutes each evening", "family", "2027-02-20", true],
    ]);
    expect(shown.question).toBe("How is her writing?");

    // analytics: invited learners, who has a booking, by homeroom, channels
    d = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
    expect(d.analytics).toMatchObject({
      learners: 5,
      withBooking: 2,
      byState: { completed: 1, checked_in: 1, cancelled: 1 },
      byChannel: { miniapp: 1, staff: 1, web: 0 },
    });
    expect(d.analytics!.byHomeroom).toEqual([
      { homeroom: "7A", learners: 2, withBooking: 2 },
      { homeroom: null, learners: 3, withBooking: 0 },
    ]);
    expect(d.analytics!.notBooked.map((l) => l.learnerId).sort()).toEqual(
      [L(3), L(6), L(7)].sort(),
    );
    expect(d.conference).toMatchObject({ name: "PTC S1 (Jan)", locked: true, booked: 2 });
    // a teacher with bookings cannot be taken off
    expect(reason(await admin("POST", `/v1/conferences/${id}/teachers`, { remove: [TARA] }))).toBe(
      "has_bookings",
    );
    // audits keep ids, never the notes
    const audits = await su.query(
      "select count(*)::int as n from audit_event where resource::text like '%paragraphing%' or resource::text like '%writing%'",
    );
    expect(audits.rows[0].n).toBe(0);
    // cancelling the conference cancels what is still booked
    expect(
      (await admin("POST", `/v1/conferences/${id}/state`, { state: "cancelled" })).statusCode,
    ).toBe(200);
    const left = await su.query(
      "select state, count(*)::int as n from k12_conference_booking where conference_id = $1 group by state order by state",
      [id],
    );
    expect(left.rows).toEqual([
      { state: "cancelled", n: 2 },
      { state: "completed", n: 1 },
    ]);
  });
  it("PTC-2: e-mails to families — invitation, confirmation, reminder, notes, cancellation", async () => {
    const admin = await as(ADMIN);
    const tara = await as(TARA_P);
    const mai = await as(MAI);
    // L2's guardian signs in with Zalo only: no address
    await su.query(
      `insert into guardian_link (org_id, guardian_principal_id, learner_id, guardian_name) values ($1, 'g-zalo-only', $2, 'Zalo parent')`,
      [NOVA, L(2)],
    );
    const W2 = { start: "2027-01-22T01:00:00.000Z", end: "2027-01-22T02:00:00.000Z" };
    const id = json<{ id: string }>(
      await admin("POST", "/v1/conferences", { ...settings, name: "PTC mail", windows: [W2] }),
    ).id;
    await admin("POST", `/v1/conferences/${id}/teachers`, { add: [TARA, BEN] });
    await admin("POST", `/v1/conferences/${id}/generate`, {});
    await tara("POST", `/v1/conferences/${id}/teachers/${TARA}`, {
      room: null,
      meetingUrl: "https://meet.example/tara",
    });
    expect(reason(await admin("POST", `/v1/conferences/${id}/invite`, {}))).toBe("not_open");
    await admin("POST", `/v1/conferences/${id}/state`, { state: "open" });
    // invitations: one per family, listing their children without a booking
    const inv = json<{ families: number; learners: number }>(
      await admin("POST", `/v1/conferences/${id}/invite`, {}),
    );
    expect(inv).toMatchObject({ ok: true, families: 2, learners: 3 });
    expect(reason(await admin("POST", `/v1/conferences/${id}/invite`, {}))).toBe(
      "invited_recently",
    );
    const d = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
    expect(d.conference).toMatchObject({ notifyEmail: true, invitedAt: expect.any(String) });
    const tSlot = d.slots.find((x) => x.teacherId === TARA)!;
    const bSlot = d.slots.find((x) => x.teacherId === BEN && x.start !== tSlot.start)!;
    const b1 = json<{ id: string }>(
      await mai("POST", `/v1/conferences/${id}/book`, {
        slotId: tSlot.id,
        learnerId: L(1),
        mode: "online",
      }),
    ).id;
    const rows = async () =>
      (
        await su.query(
          "select kind, guardian_pid, state, reason from k12_conference_mail where conference_id = $1 order by kind, guardian_pid",
          [id],
        )
      ).rows as { kind: string; guardian_pid: string; state: string; reason: string | null }[];
    expect((await rows()).map((r) => `${r.kind}:${r.guardian_pid}:${r.state}`)).toEqual([
      `confirm:${MAI}:queued`,
      "invite:g-zalo-only:queued",
      `invite:${MAI}:queued`,
      `reminder:${MAI}:queued`,
    ]);

    // the first test's mails are not this test's business
    await su.query(
      "update k12_conference_mail set state = 'skipped', reason = 'test' where conference_id <> $1",
      [id],
    );
    // the worker: a fake mailbox; addresses from "IIOS"
    const sent: { to: string; subject: string; text: string }[] = [];
    const owner = connect(t.ownerUrl, 1);
    const run = (at: number, dryRun = false) =>
      runConferenceMail({
        db: owner,
        mailer: {
          send: async (to, subject, text) => {
            sent.push({ to, subject, text });
            return true;
          },
        },
        addresses: async (_org, pids) =>
          new Map(pids.filter((p) => p === MAI).map((p) => [p, "mai@example.test"])),
        appUrl: "https://app.example.test",
        now: () => at,
        log: () => {},
        dryRun,
      });
    try {
      // 23:00 in Viet Nam: nothing goes out
      expect(await run(Date.parse("2027-01-05T16:00:00Z"))).toMatchObject({ sent: 0 });
      expect(await run(NOW)).toMatchObject({ sent: 2, skipped: 1 });
      const invite = sent.find((m) => m.subject.includes("Mời đặt lịch"))!;
      // Linh has booked by now: the invitation names L6 only
      expect(invite.text).toContain("https://app.example.test/conferences");
      expect(invite.text).not.toContain("Linh");
      const confirm = sent.find((m) => m.subject.includes("Đã đặt lịch"))!;
      expect(confirm.to).toBe("mai@example.test");
      expect(confirm.text).toContain("https://meet.example/tara");
      expect(confirm.text).toContain("08:00–08:15");
      expect((await rows()).find((r) => r.guardian_pid === "g-zalo-only")).toMatchObject({
        state: "skipped",
        reason: "no_address",
      });
      // the reminder: due 24 h before, not earlier
      expect(await run(NOW + 60_000)).toMatchObject({ sent: 0 });
      expect(await run(Date.parse(tSlot.start) - 86_400_000 + 60_000)).toMatchObject({ sent: 1 });
      expect(sent.at(-1)!.subject).toContain("Nhắc lịch họp");

      // notes sent: the mail has a link, never the notes
      await tara("POST", `/v1/conferences/bookings/${b1}/entries`, {
        kind: "note",
        body: "Secret-ish detail about reading",
        shared: true,
      });
      await tara("POST", `/v1/conferences/bookings/${b1}/share`, {});
      // a booking for L6, then cancelled by the family: the reminder is dropped
      const b2 = json<{ id: string }>(
        await mai("POST", `/v1/conferences/${id}/book`, {
          slotId: bSlot.id,
          learnerId: L(6),
          mode: "in_person",
        }),
      ).id;
      await mai("POST", `/v1/conferences/bookings/${b2}`, { action: "cancel" });
      // the family cancelled before the confirmation went: only the cancellation goes
      expect(await run(NOW + 120_000)).toMatchObject({ sent: 2, skipped: 1 });
      const notes = sent.find((m) => m.subject.includes("ghi chú"))!;
      expect(notes.text).not.toContain("Secret-ish");
      expect(sent.filter((m) => m.subject.includes("đã huỷ"))).toHaveLength(1);
      expect(sent.filter((m) => m.subject.includes("Đã đặt lịch"))).toHaveLength(1);
      const left = await rows();
      expect(
        left
          .filter((r) => r.kind === "reminder")
          .map((r) => r.state)
          .sort(),
      ).toEqual(["queued", "sent"]);
      expect(await run(Date.parse(bSlot.start) - 86_400_000 + 60_000)).toMatchObject({
        sent: 0,
        skipped: 1,
      });
      // e-mail off: nothing more is queued
      await admin("POST", `/v1/conferences/${id}`, {
        ...settings,
        name: "PTC mail",
        windows: [W2],
        notifyEmail: false,
      });
      const before = (await rows()).length;
      await mai("POST", `/v1/conferences/bookings/${b1}`, { action: "cancel" });
      expect((await rows()).length).toBe(before);
      // managers see the counts; no address stored anywhere
      const d2 = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
      expect(d2.mail).toMatchObject({ noAddress: 1, queued: 0 });
      const cols = await su.query(
        "select count(*)::int as n from k12_conference_mail where learner_ids::text like '%@%'",
      );
      expect(cols.rows[0].n).toBe(0);
    } finally {
      await owner.destroy();
    }
  });

  it("PTC-2b: see who would be invited; take back invitations not sent yet", async () => {
    const admin = await as(ADMIN);
    const tara = await as(TARA_P);
    const W3 = { start: "2027-01-25T01:00:00.000Z", end: "2027-01-25T02:00:00.000Z" };
    const id = json<{ id: string }>(
      await admin("POST", "/v1/conferences", { ...settings, name: "PTC undo", windows: [W3] }),
    ).id;
    await admin("POST", `/v1/conferences/${id}/teachers`, { add: [TARA, BEN] });
    await admin("POST", `/v1/conferences/${id}/generate`, {});
    expect(
      json<{ blocked: string | null }>(await admin("GET", `/v1/conferences/${id}/invite`)),
    ).toMatchObject({ blocked: "not_open" });
    await admin("POST", `/v1/conferences/${id}/state`, { state: "open" });
    // a teacher does not see it
    expect((await tara("GET", `/v1/conferences/${id}/invite`)).statusCode).toBe(404);
    // Mai (L1, L6) and the Zalo-only parent (L2); L3, L7 have no parent linked
    expect(json(await admin("GET", `/v1/conferences/${id}/invite`))).toEqual({
      blocked: null,
      families: 2,
      learners: 3,
      noParent: 2,
    });
    await admin("POST", `/v1/conferences/${id}/invite`, {});
    let d = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
    expect(d.mail).toMatchObject({ invitesQueued: 2 });
    expect(reason(await tara("POST", `/v1/conferences/${id}/invite/cancel`, {}))).toBe(
      "not_allowed",
    );
    expect(
      json<{ cancelled: number }>(await admin("POST", `/v1/conferences/${id}/invite/cancel`, {})),
    ).toMatchObject({ ok: true, cancelled: 2 });
    d = json<ConferenceDetail>(await admin("GET", `/v1/conferences/${id}`));
    // nothing went out: inviting again need not wait 12 hours
    expect(d.mail).toMatchObject({ invitesQueued: 0, skipped: 2 });
    expect(d.conference.invitedAt).toBeNull();
    expect(json(await admin("GET", `/v1/conferences/${id}/invite`))).toMatchObject({
      blocked: null,
    });
    const left = await su.query(
      "select state, reason, count(*)::int as n from k12_conference_mail where conference_id = $1 and kind = 'invite' group by 1, 2",
      [id],
    );
    expect(left.rows).toEqual([{ state: "skipped", reason: "cancelled_by_school", n: 2 }]);
  });

  it("PTC-2: the mail layout escapes what it is given", () => {
    const m = layout({
      school: "A <b>school</b>",
      heading: ["Tiêu đề", "Title"],
      intro: ["x", "y"],
      facts: [["Học sinh", "Student", '<script>"x"</script>']],
      link: "https://app.example.test/conferences",
      button: ["Mở", "Open"],
    });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.subject).toBe("A <b>school</b> · Tiêu đề / Title");
  });
});
