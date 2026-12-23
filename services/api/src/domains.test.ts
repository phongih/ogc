// Schedule & Attendance on the Platform API (ADR-040 §7 step 3): the demo's rules on PostgreSQL,
// through the full pipeline (mock IIOS over HTTP → authorize → DAK/RLS → audit → idempotency).
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock, type IiosMockState } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { A2E, A2M, B1E, BEN, L, LUMEN, MIA, NOVA, TARA, seedDev, sid } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
import { withTenant } from "./db.js";

const NOW = Date.parse("2026-11-23T05:00:00Z"); // Mon 12:00 center time
const DAY = 86_400_000;
const SECRET = "domains-test-secret-0123456789";
let keySeq = 0;
const key = () => `k-${Date.now()}-${++keySeq}-abcdef`;

describe.skipIf(!hasPg)("schedule & attendance — API", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let state: IiosMockState;
  let api: ReturnType<typeof buildApi>;
  let iiosUrl = "";

  beforeAll(async () => {
    ({ app: iios, state } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await t?.drop();
    await api?.close();
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    state.attachments.clear();
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
    });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const grant = async (principalId: string, orgId = NOVA) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId }),
    });
    return ((await r.json()) as { grant: string }).grant;
  };
  const as = async (principalId: string, orgId = NOVA) => {
    const g = await grant(principalId, orgId);
    const go = (
      method: "GET" | "POST" | "PUT",
      url: string,
      body?: unknown,
      k: string | null = key(),
    ) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": orgId,
          ...(method !== "GET" && k ? { "idempotency-key": k } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
    return go;
  };
  const SAM = "iios-principal-staff-1";
  const TARA_P = "iios-principal-teacher-1";
  const BEN_P = "iios-principal-teacher-2";
  const future = (days: number, utcHour: number) =>
    new Date(Math.floor(NOW / DAY) * DAY + days * DAY + utcHour * 3600_000).toISOString();

  describe("schedule (staff)", () => {
    it("overview: classes, teachers, started / marked flags; teachers get 403", async () => {
      const sam = await as(SAM);
      const o = (await sam("GET", "/v1/schedule")).json();
      expect(o.classes.map((c: { className: string }) => c.className).sort()).toEqual([
        "A2 Evening — Tue/Thu",
        "A2 Morning — Mon/Wed",
        "B1 Evening — Tue/Thu",
      ]);
      const a2 = o.classes.find((c: { classId: string }) => c.classId === A2M);
      expect(a2).toMatchObject({
        teacher: { id: TARA, name: "Tara" },
        learnerCount: 3,
        centerName: "Nova English — District 1",
      });
      expect(a2.sessions.find((s: { id: string }) => s.id === sid("k1", -2))).toMatchObject({
        started: true,
        marked: true,
      });
      expect(a2.sessions.find((s: { id: string }) => s.id === sid("k1", -1))).toMatchObject({
        started: true,
        marked: false,
      });
      expect((await (await as(TARA_P))("GET", "/v1/schedule")).statusCode).toBe(403);
    });

    it("the Front desk D1 policy narrows the overview and the writes to District 1", async () => {
      state.attachments.set(SAM, "policy-front-desk-d1");
      const sam = await as(SAM);
      const o = (await sam("GET", "/v1/schedule")).json();
      expect(o.classes.map((c: { classId: string }) => c.classId).sort()).toEqual(
        [A2M, A2E].sort(),
      );
      const r = await sam("POST", `/v1/classes/${B1E}/sessions`, {
        title: "Extra",
        at: future(6, 3),
      });
      expect(r.statusCode).toBe(403);
      expect(r.json()).toEqual({ ok: false, reason: "access_policy" });
      // …and may not change the class teacher (read-only field), even in District 1.
      expect(
        (await sam("PUT", `/v1/classes/${A2M}/teacher`, { teacherId: MIA })).json().reason,
      ).toBe("access_policy");
    });

    it("reschedule: history refused, past refused, clash explained, success saved", async () => {
      const sam = await as(SAM);
      expect(
        (await sam("POST", `/v1/sessions/${sid("k1", -1)}/reschedule`, { at: future(6, 2) })).json()
          .reason,
      ).toBe("already_started");
      expect(
        (await sam("POST", `/v1/sessions/${sid("k1", 1)}/reschedule`, { at: future(-2, 2) })).json()
          .reason,
      ).toBe("in_past");
      // Tara's A2 Morning moved onto her B1 Evening slot → clash with a plain sentence.
      const clash = (
        await sam("POST", `/v1/sessions/${sid("k1", 1)}/reschedule`, { at: future(1, 11) })
      ).json();
      expect(clash).toMatchObject({ ok: false, reason: "clash" });
      expect(clash.clashes[0]).toMatch(
        /^Tara already teaches B1 Evening — Tue\/Thu on Tue, 24\/11\/2026, 18:00$/,
      );
      const ok = await sam("POST", `/v1/sessions/${sid("k1", 1)}/reschedule`, { at: future(6, 2) });
      expect(ok.statusCode).toBe(200);
      const moved = ok
        .json()
        .classSchedule.sessions.find((s: { id: string }) => s.id === sid("k1", 1));
      expect(moved.at).toBe(future(6, 2));
    });

    it("cancel requires a replacement; the replacement links both ways", async () => {
      const sam = await as(SAM);
      const r = (
        await sam("POST", `/v1/sessions/${sid("k2", 1)}/cancel`, { replacementAt: future(7, 11) })
      ).json();
      expect(r.ok).toBe(true);
      const old = r.classSchedule.sessions.find((s: { id: string }) => s.id === sid("k2", 1));
      const repl = r.classSchedule.sessions.find(
        (s: { replaces: string | null }) => s.replaces === sid("k2", 1),
      );
      expect(old).toMatchObject({ state: "cancelled", replacedBy: repl.id });
      expect(repl).toMatchObject({ state: "scheduled", title: "B1 — Unit 3", at: future(7, 11) });
      expect(
        (
          await sam("POST", `/v1/sessions/${sid("k2", 1)}/cancel`, { replacementAt: future(8, 11) })
        ).json().reason,
      ).toBe("cancelled");
    });

    it("substitute: same teacher refused; Ben clashes (busy with A2 Evening); Mia fits", async () => {
      const sam = await as(SAM);
      const s = sid("k2", 1);
      expect(
        (await sam("PUT", `/v1/sessions/${s}/substitute`, { teacherId: TARA })).json().reason,
      ).toBe("same_teacher");
      expect(
        (await sam("PUT", `/v1/sessions/${s}/substitute`, { teacherId: BEN })).json().reason,
      ).toBe("clash");
      expect(
        (await sam("PUT", `/v1/sessions/${s}/substitute`, { teacherId: "nobody" })).json().reason,
      ).toBe("unknown_teacher");
      const ok = (await sam("PUT", `/v1/sessions/${s}/substitute`, { teacherId: MIA })).json();
      expect(ok.classSchedule.sessions.find((x: { id: string }) => x.id === s).substitute).toEqual({
        id: MIA,
        name: "Mia",
      });
    });

    it("a new class teacher applies from sessions not yet started; started ones keep held_by", async () => {
      const sam = await as(SAM);
      const r = (await sam("PUT", `/v1/classes/${A2M}/teacher`, { teacherId: MIA })).json();
      expect(r.classSchedule.teacher).toEqual({ id: MIA, name: "Mia" });
      const byId = (id: string) =>
        r.classSchedule.sessions.find((s: { id: string }) => s.id === id);
      expect(byId(sid("k1", -1)).heldBy).toEqual({ id: TARA, name: "Tara" });
      expect(byId(sid("k1", 1)).heldBy).toBeNull();
      // Tara still marks the session she held; Mia has no OGC sign-in, Ben is not its teacher.
      const tara = await as(TARA_P);
      expect((await tara("GET", `/v1/sessions/${sid("k1", -1)}/attendance`)).statusCode).toBe(200);
    });

    it("writes are idempotent and audited once", async () => {
      const sam = await as(SAM);
      const k = key();
      const body = { title: "Extra", at: future(6, 3) };
      const a = await sam("POST", `/v1/classes/${A2M}/sessions`, body, k);
      const b = await sam("POST", `/v1/classes/${A2M}/sessions`, body, k);
      expect(b.headers["idempotent-replay"]).toBe("true");
      expect(b.json()).toEqual(a.json());
      const extras = a
        .json()
        .classSchedule.sessions.filter((s: { title: string }) => s.title === "Extra");
      expect(extras).toHaveLength(1);
      expect((await sam("POST", `/v1/classes/${A2M}/sessions`, body, null)).statusCode).toBe(400);
    });
  });

  describe("attendance (teachers)", () => {
    it("my classes: a teacher's own classes; staff are not teachers", async () => {
      const mine = (await (await as(TARA_P))("GET", "/v1/me/classes")).json();
      expect(
        mine.map((c: { className: string; learnerCount: number }) => [c.className, c.learnerCount]),
      ).toEqual([
        ["A2 Morning — Mon/Wed", 3],
        ["B1 Evening — Tue/Thu", 2],
      ]);
      expect((await (await as(SAM))("GET", "/v1/me/classes")).statusCode).toBe(403);
    });

    it("Tara: her classes' sessions and to-mark; Ben sees none of hers", async () => {
      const tara = await as(TARA_P);
      const list = (await tara("GET", `/v1/classes/${A2M}/sessions`)).json();
      expect(list.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([
        [sid("k1", 2), "upcoming"],
        [sid("k1", 1), "upcoming"],
        [sid("k1", -1), "to_mark"],
        [sid("k1", -2), "marked"],
        [sid("k1", -3), "marked"],
      ]);
      expect((await tara("GET", "/v1/me/to-mark")).json().map((s: { id: string }) => s.id)).toEqual(
        [sid("k1", -1)],
      );
      const ben = await as(BEN_P);
      expect((await ben("GET", `/v1/classes/${A2M}/sessions`)).statusCode).toBe(404);
      expect((await ben("GET", `/v1/sessions/${sid("k1", -1)}/attendance`)).statusCode).toBe(404);
    });

    it("marking: started only, whole roster, latest save wins; summary from marked sessions", async () => {
      const tara = await as(TARA_P);
      const s = sid("k1", -1);
      const all = (m: string) => [1, 2, 3].map((i) => ({ learnerId: L(i), mark: m }));
      expect(
        (
          await tara("PUT", `/v1/sessions/${sid("k1", 1)}/attendance`, { marks: all("present") })
        ).json().reason,
      ).toBe("not_started");
      expect(
        (
          await tara("PUT", `/v1/sessions/${s}/attendance`, { marks: all("present").slice(0, 2) })
        ).json().reason,
      ).toBe("incomplete");
      expect(
        (
          await tara("PUT", `/v1/sessions/${s}/attendance`, {
            marks: [...all("present"), { learnerId: L(6), mark: "present" }],
          })
        ).json().reason,
      ).toBe("not_on_roster");
      expect(
        (await tara("PUT", `/v1/sessions/${s}/attendance`, { marks: all("absent") })).json().ok,
      ).toBe(true);
      const second = (
        await tara("PUT", `/v1/sessions/${s}/attendance`, { marks: all("present") })
      ).json();
      expect(second.attendance.rows.map((r: { mark: string }) => r.mark)).toEqual([
        "present",
        "present",
        "present",
      ]);
      expect(second.attendance.session.status).toBe("marked");
      const sum = (await tara("GET", `/v1/classes/${A2M}/attendance-summary`)).json();
      expect(sum.find((r: { displayName: string }) => r.displayName === "An P.")).toMatchObject({
        present: 2,
        absent: 1,
        marked: 3,
        attendedPct: 67,
        absentStreak: 0,
      });
      expect((await tara("GET", "/v1/me/to-mark")).json()).toEqual([]);
    });

    it("AT-1: staff of the center mark too; the overview, a learner's month, the family's view", async () => {
      const sam = await as(SAM);
      const s = sid("k1", -1);
      // the overview: the unmarked session, markable by staff of its center
      const o = (await sam("GET", "/v1/attendance/overview")).json();
      expect(o.scope).toBe("center");
      expect(o.classes).toHaveLength(3);
      const both = [...o.today, ...o.unmarked];
      expect(both.find((x: { id: string }) => x.id === s)).toMatchObject({
        status: "to_mark",
        canMark: true,
        learners: 3,
      });
      expect(o.learners.length).toBeGreaterThan(0);
      const pcts = o.learners.map((l: { pct: number | null }) => l.pct ?? 101);
      expect([...pcts].sort((a, b) => a - b)).toEqual(pcts); // lowest first
      const all = (m: string) => [1, 2, 3].map((i) => ({ learnerId: L(i), mark: m }));
      expect((await sam("PUT", `/v1/sessions/${s}/attendance`, { marks: all("absent") })).json().ok).toBe(true);
      const o2 = (await sam("GET", "/v1/attendance/overview")).json();
      expect([...o2.today, ...o2.unmarked].find((x: { id: string }) => x.id === s)?.status ?? "marked").toBe("marked");
      // a teacher: her own classes; a learner: not for them
      const tara = await as(TARA_P);
      const ot = (await tara("GET", "/v1/attendance/overview")).json();
      expect(ot.scope).toBe("teacher");
      expect(ot.classes.map((c: { className: string }) => c.className)).toEqual([
        "A2 Morning — Mon/Wed",
        "B1 Evening — Tue/Thu",
      ]);
      expect((await (await as("iios-principal-learner-1"))("GET", "/v1/attendance/overview")).statusCode).toBe(403);
      // a learner's month: Tara (her class) yes; Ben (not his) no
      const month = new Date(NOW + 7 * 3600_000).toISOString().slice(0, 7);
      const h = (await tara("GET", `/v1/attendance/learners/${L(1)}?month=${month}`)).json();
      expect(h.days.find((d: { sessionId: string }) => d.sessionId === s)).toMatchObject({ mark: "absent" });
      expect(h.counts.absent).toBeGreaterThan(0);
      expect((await (await as(BEN_P))("GET", `/v1/attendance/learners/${L(1)}`)).statusCode).toBe(404);
      // the family: own record, absences of the last 14 days; another child is not theirs
      const fam = (await (await as("iios-principal-guardian-1"))("GET", "/v1/me/attendance")).json();
      expect(fam.learners.length).toBe(1);
      const child = fam.learners[0];
      const self = (await (await as("iios-principal-learner-1"))("GET", "/v1/me/attendance")).json();
      expect(self.learners.map((l: { id: string }) => l.id)).toEqual([child.id]);
      const other = [1, 2, 3].map((i) => L(i)).find((x) => x !== child.id)!;
      expect((await (await as("iios-principal-guardian-1"))("GET", `/v1/attendance/learners/${other}`)).statusCode).toBe(404);
      expect((await (await as("iios-principal-guardian-1"))("GET", `/v1/attendance/learners/${child.id}`)).statusCode).toBe(200);
      // Front desk D1 narrows staff to District 1
      state.attachments.set(SAM, "policy-front-desk-d1");
      const od = (await (await as(SAM))("GET", "/v1/attendance/overview")).json();
      expect(od.centers.length).toBe(1);
      expect(od.classes.map((c: { classId: string }) => c.classId).sort()).toEqual([A2M, A2E].sort());
    });

    it("EX-1: a parent asks to be excused before the session; staff accept; it is a make-up at once", async () => {
      const mai = await as("iios-principal-guardian-1");
      const me = (await mai("GET", "/v1/me/attendance")).json();
      const child = me.learners[0];
      expect(child.upcoming.length).toBeGreaterThan(0);
      const next = child.upcoming[0];
      const ask = (body: object) => mai("POST", "/v1/me/excuses", body);
      expect((await ask({ sessionId: next.sessionId, learnerId: child.id, reason: "" })).json().reason).toBe("invalid");
      const r = (await ask({ sessionId: next.sessionId, learnerId: child.id, reason: "Sick" })).json();
      expect(r).toMatchObject({ ok: true, excuse: { state: "pending", reason: "Sick", learnerName: child.name } });
      expect((await ask({ sessionId: next.sessionId, learnerId: child.id, reason: "Again" })).json().reason).toBe(
        "already_requested",
      );
      // not before a session that has started; not for someone else's child
      expect((await ask({ sessionId: sid("k1", -1), learnerId: child.id, reason: "Late" })).json().reason).toMatch(
        /started|not_on_roster/,
      );
      const other = [1, 2, 3, 4, 5, 6].map((i) => L(i)).find((x) => x !== child.id)!;
      expect((await ask({ sessionId: next.sessionId, learnerId: other, reason: "x" })).statusCode).toBe(403);
      // staff see it waiting and decide once
      const sam = await as(SAM);
      const waiting = (await sam("GET", "/v1/excuses")).json();
      expect(waiting.map((x: { id: string }) => x.id)).toEqual([r.excuse.id]);
      expect((await sam("GET", "/v1/attendance/overview")).json().excuses).toHaveLength(1);
      expect((await (await as(BEN_P))("POST", `/v1/excuses/${r.excuse.id}/decide`, { accept: true })).statusCode).toBe(
        404,
      );
      expect((await sam("POST", `/v1/excuses/${r.excuse.id}/decide`, { accept: true, note: "Get well" })).json())
        .toMatchObject({ ok: true, excuse: { state: "accepted", decidedNote: "Get well" } });
      expect((await sam("POST", `/v1/excuses/${r.excuse.id}/decide`, { accept: false })).json().reason).toBe("decided");
      // the make-up queue has it before the session happens
      const board = (await sam("GET", "/v1/makeups")).json();
      const item = board.items.find(
        (i: { missedSessionId: string; learnerId: string }) =>
          i.missedSessionId === next.sessionId && i.learnerId === child.id,
      );
      expect(item).toMatchObject({ excused: true, status: "open" });
      // the family sees the answer; withdrawing (before the session) takes it out of the queue
      expect((await mai("GET", "/v1/me/attendance")).json().excuses[0]).toMatchObject({ state: "accepted" });
      expect((await mai("POST", `/v1/me/excuses/${r.excuse.id}/withdraw`)).json().excuse.state).toBe("withdrawn");
      const after = (await sam("GET", "/v1/makeups")).json();
      expect(
        after.items.some((i: { missedSessionId: string; learnerId: string }) => i.missedSessionId === next.sessionId && i.learnerId === child.id),
      ).toBe(false);
    });

    it("MS-1: a learner's week; a parent sees the same; others are refused", async () => {
      const linh = await as("iios-principal-learner-1");
      const w = (await linh("GET", "/v1/me/schedule")).json();
      expect(w.learners).toHaveLength(1);
      const me = w.learners[0].id;
      expect(w.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${w.weekStart}T00:00:00Z`).getUTCDay()).toBe(1); // a Monday
      expect(w.sessions.length).toBeGreaterThan(0);
      expect(w.sessions.every((x: { learnerId: string }) => x.learnerId === me)).toBe(true);
      expect(w.sessions[0]).toMatchObject({ centerName: expect.any(String), kind: "regular" });
      expect(w.next[0]).toMatchObject({ status: "upcoming", learnerId: me });
      const mai = (await (await as("iios-principal-guardian-1"))("GET", "/v1/me/schedule")).json();
      expect(mai.sessions.map((x: { sessionId: string }) => x.sessionId)).toEqual(
        w.sessions.map((x: { sessionId: string }) => x.sessionId),
      );
      // another week
      const later = (await linh("GET", `/v1/me/schedule?week=2027-01-04`)).json();
      expect(later.weekStart).toBe("2027-01-04");
      expect((await (await as(TARA_P))("GET", "/v1/me/schedule")).statusCode).toBe(403);
      // GU-2: the child switcher
      const kids = (await (await as("iios-principal-guardian-1"))("GET", "/v1/me/children")).json();
      expect(kids).toEqual([{ id: me, name: expect.any(String), classes: expect.any(Array), centers: expect.any(Array) }]);
      expect(kids[0].classes.length).toBeGreaterThan(0);
      expect((await linh("GET", "/v1/me/children")).json().map((k: { id: string }) => k.id)).toEqual([me]);
      expect((await (await as(TARA_P))("GET", "/v1/me/children")).statusCode).toBe(403);
    });

    it("TM-1: Teaching Mode — start, the projector follows the remote, stars become XP, end resumes", async () => {
      const tara = await as(TARA_P);
      const list = (await tara("GET", "/v1/live/classes")).json();
      const a2 = list.find((c: { classId: string }) => c.classId === A2M);
      expect(a2.course).toMatchObject({ ref: "CS-A2-EVERYDAY" });
      expect(a2.course.lessons.length).toBeGreaterThan(0);
      expect(a2.open).toBeNull();
      expect((await (await as(BEN_P))("GET", "/v1/live/classes")).json().some((c: { classId: string }) => c.classId === A2M)).toBe(false);
      expect((await (await as("iios-principal-learner-1"))("GET", "/v1/live/classes")).statusCode).toBe(403);
      const id = (await tara("POST", "/v1/live", { classId: A2M })).json().id as string;
      expect((await tara("POST", "/v1/live", { classId: A2M })).json().id).toBe(id); // one open per class
      const v = (await tara("GET", `/v1/live/${id}`)).json();
      expect(v.roster).toHaveLength(3);
      expect(v.lessons.length).toBe(a2.course.lessons.length);
      expect(v.state).toMatchObject({ lesson: 0, slide: 0, reveal: false });
      expect((await (await as(BEN_P))("GET", `/v1/live/${id}`)).statusCode).toBe(404);
      // the projector waits; the phone moves the slide; the projector wakes with the new state
      const waiting = tara("GET", `/v1/live/${id}/pulse?after=${v.version}`);
      await new Promise((r) => setTimeout(r, 50));
      expect((await tara("POST", `/v1/live/${id}/state`, { slide: 2, reveal: true })).json()).toMatchObject({ ok: true });
      const p = (await waiting).json();
      expect(p.version).toBe(v.version + 1);
      expect(p.state).toMatchObject({ slide: 2, reveal: true });
      expect((await tara("POST", `/v1/live/${id}/state`, { slide: -1 })).json().reason).toBe("invalid");
      // stars: on the roster only; the learner earns "Class star" XP
      expect((await tara("POST", `/v1/live/${id}/stars`, { learnerIds: [L(6)], points: 1 })).json().reason).toBe("not_on_roster");
      expect((await tara("POST", `/v1/live/${id}/stars`, { learnerIds: [L(1), L(2)], points: 2 })).json().ok).toBe(true);
      const p2 = (await tara("GET", `/v1/live/${id}/pulse?after=0`)).json();
      expect(p2.stars[L(1)]).toBe(2);
      expect(p2.state.cheer.points).toBe(2);
      // end: notes and where it stopped; the next start resumes there
      expect((await tara("POST", `/v1/live/${id}/end`, { notes: "Unit 1 done, homework p.12" })).json().ok).toBe(true);
      const after = (await tara("GET", "/v1/live/classes")).json().find((c: { classId: string }) => c.classId === A2M);
      expect(after.open).toBeNull();
      expect(after.last).toMatchObject({ lesson: 0, slide: 2, notes: "Unit 1 done, homework p.12" });
      const id2 = (await tara("POST", "/v1/live", { classId: A2M })).json().id;
      expect(id2).not.toBe(id);
      expect((await tara("GET", `/v1/live/${id2}`)).json().state).toMatchObject({ lesson: 0, slide: 2 });
      expect((await tara("POST", `/v1/live/${id}/state`, { slide: 3 })).json().reason).toBe("ended");
    });

    it("LQ-1: the class answers on their devices — no key leaks, one answer each, right = a star", async () => {
      const tara = await as(TARA_P);
      const linh = await as("iios-principal-learner-1");
      const self = (await linh("GET", "/v1/me/attendance")).json().learners[0].id as string;
      expect((await linh("GET", "/v1/me/live")).json()).toEqual([]);
      const id = (await tara("POST", "/v1/live", { classId: A2M })).json().id as string;
      const mine = (await linh("GET", "/v1/me/live")).json();
      expect(mine.map((x: { id: string }) => x.id)).toEqual([id]);
      expect((await linh("GET", `/v1/live/${id}/seat`)).json().learner.id).toBe(self);
      expect((await linh("GET", `/v1/live/${id}`)).statusCode).toBe(404); // no lesson content
      expect((await (await as(BEN_P))("GET", `/v1/live/${id}/seat`)).statusCode).toBe(404);
      // a choice question; the learner's device never gets the key before the results
      const bad = await tara("POST", `/v1/live/${id}/ask`, { action: "open", kind: "choice", prompt: "x", options: ["a"], correct: 0, answers: [], image: null });
      expect(bad.json().reason).toBe("invalid");
      expect((await linh("POST", `/v1/live/${id}/ask`, { action: "clear" })).statusCode).toBe(404);
      await tara("POST", `/v1/live/${id}/ask`, { action: "open", kind: "choice", prompt: "Which is a drink?", options: ["Bread", "Juice", "Rice"], correct: 1, answers: [], image: null });
      const lp = (await linh("GET", `/v1/live/${id}/pulse?after=0`)).json();
      expect(lp.state.ask).toMatchObject({ prompt: "Which is a drink?", correct: null, open: true });
      expect(lp.tally).toBeUndefined();
      const askId = lp.state.ask.id as string;
      expect((await linh("POST", `/v1/live/${id}/answer`, { askId, choice: 1, learnerId: L(6) })).json().reason).toBe("not_allowed");
      expect((await linh("POST", `/v1/live/${id}/answer`, { askId, choice: 1 })).json().ok).toBe(true);
      expect((await linh("POST", `/v1/live/${id}/answer`, { askId, choice: 0 })).json().reason).toBe("already");
      // the class device: the teacher answers for a learner of the class, by name
      const other = [1, 2, 3].map((i) => L(i)).find((x) => x !== self)!;
      expect((await tara("POST", `/v1/live/${id}/answer`, { askId, choice: 0 })).json().reason).toBe("invalid");
      expect((await tara("POST", `/v1/live/${id}/answer`, { askId, choice: 0, learnerId: L(6) })).json().reason).toBe("not_on_roster");
      expect((await tara("POST", `/v1/live/${id}/answer`, { askId, choice: 0, learnerId: other })).json().ok).toBe(true);
      const tp = (await tara("GET", `/v1/live/${id}/pulse?after=0`)).json();
      expect(tp.tally).toMatchObject({ answered: 2, total: 3, counts: [1, 1, 0], correctCount: 1 });
      expect(tp.tally.fastest.map((f: { learnerId: string }) => f.learnerId)).toEqual([self]);
      expect(tp.stars[self]).toBe(1); // a right answer is a star
      expect(tp.stars[other]).toBeUndefined();
      // before the results the learner sees no verdict; after "show" they do
      expect((await linh("GET", `/v1/live/${id}/pulse?after=0`)).json().mine).toMatchObject({ choice: 1, correct: null });
      // closed answers can be reopened (results hidden again)
      await tara("POST", `/v1/live/${id}/ask`, { action: "close" });
      expect((await tara("POST", `/v1/live/${id}/answer`, { askId, choice: 1, learnerId: L(3) === other ? L(2) : L(3) })).json().reason).toBe("closed");
      await tara("POST", `/v1/live/${id}/ask`, { action: "reopen" });
      expect((await linh("GET", `/v1/live/${id}/pulse?after=0`)).json().state.ask).toMatchObject({ open: true, show: false });
      await tara("POST", `/v1/live/${id}/ask`, { action: "show", show: true });
      const shown = (await linh("GET", `/v1/live/${id}/pulse?after=0`)).json();
      expect(shown.mine.correct).toBe(true);
      expect(shown.state.ask).toMatchObject({ correct: 1, open: false });
      expect(Object.keys(shown.stars)).toEqual([self]); // only their own stars
      expect((await tara("POST", `/v1/live/${id}/answer`, { askId, choice: 1, learnerId: L(3) === other ? L(2) : L(3) })).json().reason).toBe("closed");
      // a typed answer: case, spaces and end punctuation do not count; a free answer is not scored
      await tara("POST", `/v1/live/${id}/ask`, { action: "open", kind: "text", prompt: "mì, bún", options: [], correct: null, answers: ["noodles", "noodle"], image: null });
      const t2 = (await linh("GET", `/v1/live/${id}/pulse?after=0`)).json().state.ask;
      expect(t2.answers).toEqual([]);
      expect((await linh("POST", `/v1/live/${id}/answer`, { askId: t2.id, text: "  Noodles! " })).json().ok).toBe(true);
      await tara("POST", `/v1/live/${id}/answer`, { askId: t2.id, text: "rice", learnerId: other });
      const tp2 = (await tara("GET", `/v1/live/${id}/pulse?after=0`)).json();
      expect(tp2.tally.correctCount).toBe(1);
      expect(tp2.tally.texts).toHaveLength(2);
      expect(tp2.stars[self]).toBe(2);
      await tara("POST", `/v1/live/${id}/end`, {});
      expect((await linh("GET", "/v1/me/live")).json()).toEqual([]);
      // TR-1: the lesson's report — the learner (and family), the teacher; not another teacher
      const mineR = (await linh("GET", "/v1/me/class-reports")).json();
      expect(mineR[0]).toMatchObject({ liveId: id, learnerId: self, stars: 2, answered: 2, scored: 2, right: 2 });
      const theirs = (await tara("GET", `/v1/learners/${other}/class-reports`)).json();
      expect(theirs[0]).toMatchObject({ liveId: id, answered: 2, scored: 2, right: 0, stars: 0 });
      expect((await (await as(BEN_P))("GET", `/v1/learners/${other}/class-reports`)).statusCode).toBe(404);
    });

    it("TM-3: another screen pairs with a code, follows the lesson, and is removed", async () => {
      const tara = await as(TARA_P);
      const pub = (method: "GET" | "POST", url: string, headers: Record<string, string> = {}) =>
        api.inject({ method, url, headers, remoteAddress: "127.0.0.1" });
      const id = (await tara("POST", "/v1/live", { classId: A2M })).json().id as string;
      const { code, token } = (await pub("POST", "/v1/public/displays")).json();
      expect(code).toMatch(/^\d{6}$/);
      expect((await pub("GET", `/v1/public/displays/claim?token=${token}`)).json()).toEqual({ paired: false });
      // a wrong code, someone else's class, a learner: refused
      expect((await tara("POST", `/v1/live/${id}/displays`, { code: code === "000000" ? "000001" : "000000", role: "board" })).json().reason).toBe("wrong_code");
      expect((await (await as(BEN_P))("POST", `/v1/live/${id}/displays`, { code, role: "board" })).json().reason).toBe("not_found");
      expect((await tara("POST", `/v1/live/${id}/displays`, { code, role: "board", label: "TV cuối lớp" })).json().ok).toBe(true);
      const claim = (await pub("GET", `/v1/public/displays/claim?token=${token}`)).json();
      expect(claim).toMatchObject({ paired: true, role: "board" });
      expect((await pub("GET", `/v1/public/displays/claim?token=${token}`)).statusCode).toBe(404); // handed over once
      const k = { "x-display-key": claim.key as string };
      const v = (await pub("GET", "/v1/public/displays/view", k)).json();
      expect(v).toMatchObject({ id, role: "board" });
      expect(v.roster.length).toBeGreaterThan(0);
      expect((await tara("GET", `/v1/live/${id}/displays`)).json()).toMatchObject([{ role: "board", label: "TV cuối lớp" }]);
      // the screen follows the remote; it never gets the answer key before the results
      await tara("POST", `/v1/live/${id}/ask`, { action: "open", kind: "choice", prompt: "x", options: ["a", "b"], correct: 1, answers: [], image: null });
      const p = (await pub("GET", `/v1/public/displays/pulse?after=${v.version}`, k)).json();
      expect(p.state.ask).toMatchObject({ open: true, correct: null });
      // a forged key, then removal
      expect((await pub("GET", "/v1/public/displays/view", { "x-display-key": `${claim.key}x` })).statusCode).toBe(404);
      const did = (await tara("GET", `/v1/live/${id}/displays`)).json()[0].id;
      expect((await tara("POST", `/v1/live/${id}/displays/${did}/remove`, {})).json().ok).toBe(true);
      expect((await pub("GET", "/v1/public/displays/pulse?after=0", k)).json().removed).toBe(true);
      expect((await pub("GET", "/v1/public/displays/view", k)).statusCode).toBe(404);
      await tara("POST", `/v1/live/${id}/end`, {});
    });

    it("a substitute marks that one session; the 'own classes only' policy stops it", async () => {
      // Ben (free in the morning) substitutes for A2 Morning's session that is still to mark.
      const sam = await as(SAM);
      const s = sid("k1", -1);
      expect((await sam("PUT", `/v1/sessions/${s}/substitute`, { teacherId: BEN })).json().ok).toBe(
        true,
      );
      const ben = await as(BEN_P);
      const marks = [1, 2, 3].map((i) => ({ learnerId: L(i), mark: "present" }));
      expect((await ben("GET", `/v1/sessions/${s}/attendance`)).statusCode).toBe(200);
      state.attachments.set(BEN_P, "policy-own-classes");
      const narrowed = await as(BEN_P);
      expect((await narrowed("PUT", `/v1/sessions/${s}/attendance`, { marks })).json().reason).toBe(
        "not_found",
      );
      state.attachments.delete(BEN_P);
      const final = (
        await (
          await as(BEN_P)
        )("PUT", `/v1/sessions/${s}/attendance`, { marks })
      ).json();
      expect(final).toMatchObject({ ok: true });
    });
  });

  describe("tenant isolation", () => {
    it("the database refuses a row in one organization that points at another's class", async () => {
      await expect(
        withTenant(t.app, { orgId: LUMEN, principalId: "x", requestId: "x" }, (tx) =>
          tx
            .insertInto("session")
            .values({
              org_id: LUMEN,
              id: "smuggled",
              class_id: A2M,
              title: "x",
              at: new Date(NOW + DAY),
              substitute_id: null,
              held_by: null,
              replaced_by: null,
              replaces: null,
            })
            .execute(),
        ),
      ).rejects.toThrow(/foreign key/);
    });

    it("Lumen staff and teachers see none of Nova; ids from Nova resolve to nothing", async () => {
      const lumen = await as("iios-principal-staff-org2", LUMEN);
      const o = (await lumen("GET", "/v1/schedule")).json();
      expect(o.classes.map((c: { className: string }) => c.className)).toEqual(["Starter — Sat"]);
      expect(
        (
          await lumen("POST", `/v1/sessions/${sid("k1", 1)}/reschedule`, { at: future(6, 2) })
        ).json().reason,
      ).toBe("not_found");
      expect(
        (
          await lumen("POST", `/v1/classes/${A2E}/sessions`, { title: "x", at: future(6, 2) })
        ).json().reason,
      ).toBe("not_found");
    });
  });
});
