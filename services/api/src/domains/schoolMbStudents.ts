/*
 * K12-MB-3b (owner 25/12): students and parents from ManageBac, as on the school's EduOS, within
 * OGC's guards:
 *  - nothing is read or imported before the school recorded its signed student data privacy
 *    agreement (0057); only the school's administrator imports (the directory queue is theirs);
 *  - "Read from ManageBac" keeps the active students, the parents and the students' class
 *    memberships in k12_mb_stage, a part at a time (nginx gives the API about 15 s);
 *  - the import plans from that reading: students become learners through the directory queue
 *    (invited with their school e-mail), within the school's learner limit; once they exist, their
 *    profile (birthday, gender, student number), school-year enrolments and homeroom place are
 *    written, parents are added with their children and the students join their classes;
 *  - a parent's link stays unverified until another staff member verifies it (D-14: the kernel
 *    refuses the person who imported); the parent's consent is recorded from the school's
 *    enrolment records with the agreement's version (ADR-050), once per student.
 * No photo here (MB-3c). Phone numbers are not read.
 */
import { sql } from "kysely";
import { z } from "zod";
import type { StudentsPlan, StudentsRead, StudentsStepResult } from "@ogc/contracts";
import type { Api, Caller } from "../server.js";
import type { IiosClient, DirectoryState } from "../iios.js";
import {
  MbError,
  STAGE_KINDS,
  stagePage,
  type MbClient,
  type MbMembership,
  type MbParent,
  type MbStudent,
  type StageKind,
} from "../managebac.js";

const BUDGET_MS = 6_000;
const DEADLINE_MS = 9_000;
const ENROL_CHUNK = 150;

export interface StudentsState {
  programmes: Map<string, string>; // ManageBac programme code → OGC programme
  currentYear: Map<string, string>; // programme → its current year
  grades: Map<string, string>; // `${programme}|${number}` → grade
  ext: { student: Map<string, string>; guardian: Map<string, string>; class: Map<string, string> };
  learners: Set<string>;
  learnerCount: number;
  k12Classes: Map<string, { year: string; grade: string | null }>;
  roster: Set<string>; // `${class}|${learner}`
  enrolments: Set<string>; // `${learner}|${year}`
  homeroomMembers: Set<string>; // `${learner}|${year}`
  homerooms: Map<string, string[]>; // `${year}|${grade}` → homerooms
  emails: Map<string, string>; // sign-in e-mail → principal
  roleOf: (principal: string) => "learner" | "guardian" | "teacher" | "staff" | null;
  claims: Set<string>; // `${guardian}|${learner}` (claimed or linked)
  pending: boolean;
  cap: number;
}

export interface StudentsOps {
  createLearners: { mbId: string; name: string; email: string }[];
  linkStudents: { mbId: string; learner: string }[];
  createGuardians: { mbId: string; name: string; email: string; learners: string[] }[];
  linkGuardians: { mbId: string; guardian: string }[];
  claims: { guardian: string; learners: string[] }[];
  enrol: { class: string; learners: string[] }[];
  profiles: { learner: string; s: MbStudent }[];
  enrolments: { learner: string; year: string; grade: string }[];
  homeroomMembers: { learner: string; year: string; homeroom: string }[];
  /** K12-MB-3c: the parents' phone numbers from the school's records */
  phones: { guardian: string; phone: string }[];
}

/** What an import would do now, from what was read and what OGC has. */
export function planStudents(
  read: { students: MbStudent[]; parents: MbParent[]; memberships: MbMembership[] },
  s: StudentsState,
): {
  plan: Omit<
    StudentsPlan,
    "at" | "applied" | "readAt" | "toVerify" | "toConsent" | "queued" | "failed" | "more"
  >;
  ops: StudentsOps;
} {
  const ops: StudentsOps = {
    createLearners: [],
    linkStudents: [],
    createGuardians: [],
    linkGuardians: [],
    claims: [],
    enrol: [],
    profiles: [],
    enrolments: [],
    homeroomMembers: [],
    phones: [],
  };
  const skip = new Map<string, number>();
  const gskip = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const st = { linked: 0, matched: 0, create: 0, waiting: 0 };
  const gd = { linked: 0, matched: 0, create: 0, claims: 0, waiting: 0 };
  let room = Math.max(0, s.cap - s.learnerCount);
  const used = new Set<string>();
  // a ManageBac student → their OGC learner, when it exists in OGC
  const ready = new Map<string, string>();
  const plannedEnrol = new Set<string>();
  const enrol = (learner: string, year: string, grade: string | null) => {
    if (!grade) return;
    const k = `${learner}|${year}`;
    if (s.enrolments.has(k) || plannedEnrol.has(k)) return;
    plannedEnrol.add(k);
    ops.enrolments.push({ learner, year, grade });
  };

  for (const x of read.students) {
    const programme = s.programmes.get(x.code);
    const year = programme ? s.currentYear.get(programme) : undefined;
    if (!programme || !year) {
      bump(skip, "no_programme");
      continue;
    }
    let learner = s.ext.student.get(x.id) ?? null;
    if (learner) st.linked++;
    else {
      const owner = x.email ? s.emails.get(x.email) : undefined;
      if (owner && s.roleOf(owner) === "learner") {
        learner = owner;
        st.matched++;
        ops.linkStudents.push({ mbId: x.id, learner });
      } else if ((owner && s.roleOf(owner) !== "learner") || (x.email && used.has(x.email))) {
        bump(skip, "email_in_use");
        continue;
      } else if (room <= 0) {
        bump(skip, "over_cap");
        continue;
      } else {
        room--;
        st.create++;
        if (x.email) used.add(x.email);
        ops.createLearners.push({ mbId: x.id, name: x.name, email: x.email });
        continue;
      }
    }
    if (!s.learners.has(learner)) {
      st.waiting++;
      continue;
    }
    ready.set(x.id, learner);
    ops.profiles.push({ learner, s: x });
    // ManageBac's grade_number is the grade + 1 (MB-2e)
    const grade =
      x.gradeNumber !== null ? (s.grades.get(`${programme}|${x.gradeNumber - 1}`) ?? null) : null;
    enrol(learner, year, grade);
    const hr = grade ? (s.homerooms.get(`${year}|${grade}`) ?? []) : [];
    if (hr.length === 1 && !s.homeroomMembers.has(`${learner}|${year}`))
      ops.homeroomMembers.push({ learner, year, homeroom: hr[0]! });
  }

  // classes: the students who exist join their ManageBac classes (and that class's school year)
  const toClass = new Map<string, Set<string>>();
  for (const m of read.memberships) {
    const learner = ready.get(m.userId);
    const klass = s.ext.class.get(m.classId);
    const k = klass ? s.k12Classes.get(klass) : undefined;
    if (!learner || !klass || !k) continue;
    enrol(learner, k.year, k.grade);
    if (s.roster.has(`${klass}|${learner}`)) continue;
    if (!toClass.has(klass)) toClass.set(klass, new Set());
    toClass.get(klass)!.add(learner);
  }
  let rosterLearners = 0;
  for (const [klass, ls] of toClass) {
    const all = [...ls];
    rosterLearners += all.length;
    for (let i = 0; i < all.length; i += ENROL_CHUNK)
      ops.enrol.push({ class: klass, learners: all.slice(i, i + ENROL_CHUNK) });
  }

  // parents: with their children who exist in OGC; links wait for another staff member (D-14)
  const gUsed = new Set<string>();
  for (const p of read.parents) {
    const kids = [
      ...new Set(p.children.map((c) => ready.get(c.id)).filter((x): x is string => !!x)),
    ];
    let guardian = s.ext.guardian.get(p.id) ?? null;
    if (!guardian) {
      if (!p.email) {
        bump(gskip, "no_email");
        continue;
      }
      const owner = s.emails.get(p.email);
      if (owner && s.roleOf(owner) === "guardian") {
        guardian = owner;
        gd.matched++;
        ops.linkGuardians.push({ mbId: p.id, guardian });
      } else if (owner || gUsed.has(p.email) || used.has(p.email)) {
        bump(gskip, "email_in_use");
        continue;
      } else {
        if (!kids.length) {
          gd.waiting++;
          continue;
        }
        gUsed.add(p.email);
        gd.create++;
        ops.createGuardians.push({
          mbId: p.id,
          name: p.name,
          email: p.email,
          learners: kids.slice(0, 15),
        });
        continue;
      }
    } else gd.linked++;
    if (p.phone) ops.phones.push({ guardian, phone: p.phone });
    const missing = kids.filter((l) => !s.claims.has(`${guardian}|${l}`));
    if (missing.length) {
      gd.claims += missing.length;
      ops.claims.push({ guardian, learners: missing.slice(0, 15) });
    }
  }

  return {
    plan: {
      read: {
        students: read.students.length,
        parents: read.parents.length,
        memberships: read.memberships.length,
      },
      students: {
        ...st,
        skipped: [...skip].map(([reason, n]) => ({ reason: reason as never, n })),
      },
      guardians: {
        ...gd,
        skipped: [...gskip].map(([reason, n]) => ({ reason: reason as never, n })),
      },
      records: {
        students: ops.profiles.length,
        enrolments: ops.enrolments.length,
        homerooms: ops.homeroomMembers.length,
      },
      roster: { learners: rosterLearners, classes: toClass.size },
      cap: { limit: s.cap, now: s.learnerCount },
    },
    ops,
  };
}

export interface MbStudentsDeps {
  isK12: (c: Caller) => Promise<boolean>;
  canConnect: (c: Caller) => boolean;
  canImport: (c: Caller) => boolean;
  /** the school's ManageBac client (null: not connected), whose calls end by `deadline` */
  client: (c: Caller, deadline: number) => Promise<MbClient | null>;
  iios?: IiosClient;
}

const grantOf = (h: { authorization?: string }) => (h.authorization ?? "").slice(7).trim();
const K12_CAP = 400;

export function registerMbStudents(app: Api, deps: MbStudentsDeps): void {
  const d = deps.iios?.directory;
  const dpaOf = (c: Caller) =>
    c.tenant((tx) =>
      tx
        .selectFrom("k12_dpa")
        .select(["version"])
        .orderBy("recorded_at", "desc")
        .executeTakeFirst(),
    );
  /** true when the request was refused (and answered) */
  const gate = async (
    caller: Caller,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
    admin: boolean,
  ): Promise<boolean> => {
    const no = async (status: number, reason: string) => {
      await reply.code(status).send({ ok: false, reason });
      return true;
    };
    if (caller.ctx.role !== "staff") return no(403, "not_staff");
    if (!(await deps.isK12(caller))) return no(404, "no_k12_package");
    if (admin ? !deps.canConnect(caller) : !deps.canImport(caller))
      return no(403, admin ? "not_org_admin" : "access_policy");
    if (!d) return no(501, "not_configured");
    if (!(await dpaOf(caller))) return no(409, "no_dpa");
    return false;
  };

  // 1. Read from ManageBac, a part at a time (the first part clears the last reading)
  app.secured("POST", "/v1/school/managebac/students/read", async (caller, req, reply) => {
    if (await gate(caller, reply, true)) return;
    const B = z
      .object({
        next: z
          .object({
            kind: z.enum(STAGE_KINDS as [StageKind, ...StageKind[]]),
            page: z.number().int().min(1).max(2000),
          })
          .nullable(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    let at = B.data.next ?? { kind: "student" as StageKind, page: 1 };
    const got: { kind: StageKind; extId: string; data: unknown }[] = [];
    let pages = 1;
    let page = at.page;
    let next: StudentsRead["next"] = at;
    try {
      while (next && (got.length === 0 || Date.now() - started < BUDGET_MS)) {
        const r = await stagePage(c, next.kind, next.page);
        for (const x of r.rows) got.push({ kind: next.kind, ...x });
        pages = r.totalPages;
        page = next.page;
        if (next.page < r.totalPages) next = { kind: next.kind, page: next.page + 1 };
        else {
          const i = STAGE_KINDS.indexOf(next.kind);
          next = i + 1 < STAGE_KINDS.length ? { kind: STAGE_KINDS[i + 1]!, page: 1 } : null;
        }
        at = next ?? at;
      }
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      if (st === 401 || st === 403)
        return reply.code(502).send({ ok: false, reason: "token_refused" });
      // out of time or ManageBac slow: what was read is kept, the next part goes on
      if (!got.length) return reply.code(502).send({ ok: false, reason: "managebac_unreachable" });
    }
    const counts = await caller.write<unknown>(
      "POST /v1/school/managebac/students/read",
      { next: B.data.next, n: got.length },
      async (tx) => {
        const now = new Date(caller.now());
        if (!B.data.next) await tx.deleteFrom("k12_mb_stage").execute();
        await tx
          .deleteFrom("k12_mb_stage")
          .where("fetched_at", "<", new Date(caller.now() - 7 * 86_400_000))
          .execute();
        for (let i = 0; i < got.length; i += 500)
          await tx
            .insertInto("k12_mb_stage")
            .values(
              got.slice(i, i + 500).map((x) => ({
                org_id: caller.ctx.orgId,
                kind: x.kind,
                ext_id: x.extId,
                data: JSON.stringify(x.data),
                fetched_at: now,
              })),
            )
            .onConflict((oc) =>
              oc.columns(["org_id", "kind", "ext_id"]).doUpdateSet((eb) => ({
                data: eb.ref("excluded.data"),
                fetched_at: now,
              })),
            )
            .execute();
        const n = await sql<{ kind: StageKind; n: number }>`
          select kind, count(*)::int as n from k12_mb_stage group by kind`.execute(tx);
        const of = (k: StageKind) => n.rows.find((x) => x.kind === k)?.n ?? 0;
        const read: StudentsRead = {
          next,
          counts: { students: of("student"), parents: of("parent"), memberships: of("membership") },
          page,
          pages,
        };
        return {
          status: 200,
          body: { ok: true, read },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-students-read" },
            outcome: "allowed" as const,
            after: { rows: got.length, done: next === null },
          },
        };
      },
    );
    return counts;
  });

  // what OGC has, for the plan
  const stateOf = async (caller: Caller, dir: DirectoryState): Promise<StudentsState> =>
    caller.tenant(async (tx) => {
      const [ext, years, grades, learners, k12c, roster, enr, hrm, hr, teachers, staff, links, pk] =
        await Promise.all([
          tx
            .selectFrom("k12_ext")
            .select(["kind", "ext_id", "ogc_id"])
            .where("source", "=", "managebac")
            .execute(),
          tx
            .selectFrom("k12_year")
            .select(["id", "programme_id"])
            .where("is_current", "=", true)
            .execute(),
          tx.selectFrom("k12_grade").select(["id", "programme_id", "number"]).execute(),
          tx.selectFrom("learner").select(["id", "principal_id"]).execute(),
          tx.selectFrom("k12_class").select(["class_id", "year_id", "grade_id"]).execute(),
          tx.selectFrom("roster").select(["class_id", "learner_id"]).execute(),
          tx.selectFrom("k12_enrolment").select(["learner_id", "year_id"]).execute(),
          tx.selectFrom("k12_homeroom_member").select(["learner_id", "year_id"]).execute(),
          tx.selectFrom("k12_homeroom").select(["id", "year_id", "grade_id"]).execute(),
          tx.selectFrom("teacher").select(["id", "principal_id"]).execute(),
          tx.selectFrom("staff_member").select(["principal_id"]).execute(),
          tx.selectFrom("guardian_link").select(["guardian_principal_id", "learner_id"]).execute(),
          sql<{ packages: string[]; max_learners: number | null }>`
            select packages, max_learners from org_package where customer_org = ${caller.ctx.orgId}`
            .execute(tx)
            .then((r) => r.rows[0]),
        ]);
      const map = (k: string) =>
        new Map(ext.filter((x) => x.kind === k).map((x) => [x.ext_id, x.ogc_id]));
      const homerooms = new Map<string, string[]>();
      for (const h of hr) {
        const k = `${h.year_id}|${h.grade_id}`;
        homerooms.set(k, [...(homerooms.get(k) ?? []), h.id]);
      }
      const role = new Map<string, "learner" | "guardian" | "teacher" | "staff">();
      for (const x of staff) role.set(x.principal_id, "staff");
      for (const x of teachers) role.set(x.principal_id ?? x.id, "teacher");
      for (const x of learners) role.set(x.principal_id ?? x.id, "learner");
      for (const x of dir.claims) if (!role.has(x.guardian)) role.set(x.guardian, "guardian");
      for (const x of links)
        if (!role.has(x.guardian_principal_id)) role.set(x.guardian_principal_id, "guardian");
      // a person the queue is still adding: their role from the request
      for (const r of dir.requests)
        if (r.kind === "add_person" && typeof r.payload.id === "string" && !role.has(r.payload.id))
          role.set(r.payload.id, String(r.payload.role) as never);
      const emails = new Map<string, string>();
      for (const x of dir.signIn) if (x.email) emails.set(x.email.toLowerCase(), x.principal);
      return {
        programmes: map("programme"),
        currentYear: new Map(years.map((y) => [y.programme_id, y.id])),
        grades: new Map(grades.map((g) => [`${g.programme_id}|${g.number}`, g.id])),
        ext: { student: map("student"), guardian: map("guardian"), class: map("class") },
        learners: new Set(learners.map((l) => l.id)),
        learnerCount: learners.length,
        k12Classes: new Map(k12c.map((k) => [k.class_id, { year: k.year_id, grade: k.grade_id }])),
        roster: new Set(roster.map((r) => `${r.class_id}|${r.learner_id}`)),
        enrolments: new Set(enr.map((e) => `${e.learner_id}|${e.year_id}`)),
        homeroomMembers: new Set(hrm.map((e) => `${e.learner_id}|${e.year_id}`)),
        homerooms,
        emails,
        roleOf: (p) => role.get(p) ?? null,
        claims: new Set([
          ...dir.claims.map((c) => `${c.guardian}|${c.learner}`),
          ...links.map((l) => `${l.guardian_principal_id}|${l.learner_id}`),
        ]),
        pending: dir.requests.some((r) => r.state === "pending"),
        cap: pk?.max_learners ?? (pk?.packages?.includes("k12") ? K12_CAP : 15),
      };
    });

  const readOf = (caller: Caller) =>
    caller.tenant(async (tx) => {
      const rows = await tx
        .selectFrom("k12_mb_stage")
        .select(["kind", "data", "fetched_at"])
        .execute();
      const of = <T>(k: StageKind) =>
        rows
          .filter((r) => r.kind === k)
          .map((r) => (typeof r.data === "string" ? JSON.parse(r.data) : r.data) as T);
      const at = rows.reduce<Date | null>(
        (a, r) => (!a || r.fetched_at > a ? r.fetched_at : a),
        null,
      );
      return {
        students: of<MbStudent>("student"),
        parents: of<MbParent>("parent"),
        memberships: of<MbMembership>("membership"),
        at: at ? new Date(at).toISOString() : null,
      };
    });

  // 2. Preview (apply: false) or import (apply: true), from the last reading
  app.secured("POST", "/v1/school/managebac/students", async (caller, req, reply) => {
    if (await gate(caller, reply, true)) return;
    const B = z.object({ apply: z.boolean() }).strict().safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const grant = grantOf(req.headers);
    const dir = await d!.state(grant, caller.ctx.orgId, []);
    if (dir === "denied") return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!dir) return reply.code(503).send({ ok: false, reason: "iios_unavailable" });
    const read = await readOf(caller);
    if (!read.students.length) return reply.code(409).send({ ok: false, reason: "nothing_read" });
    const state = await stateOf(caller, dir);
    const { plan, ops } = planStudents(read, state);
    const mbLearners = new Set(state.ext.student.values());
    const mbGuardians = new Set(state.ext.guardian.values());
    const toVerify = dir.claims.filter((c) => !c.verifiedAt && mbGuardians.has(c.guardian)).length;
    const consented = await caller.tenant((tx) =>
      tx
        .selectFrom("k12_student")
        .select("learner_id")
        .where("mb_consent_at", "is not", null)
        .execute(),
    );
    const done = new Set(consented.map((x) => x.learner_id));
    const toConsent = [...mbLearners].filter((l) => state.learners.has(l) && !done.has(l)).length;
    let queued = 0;
    let failed = 0;
    let more = false;
    const links: { kind: "student" | "guardian"; extId: string; ogcId: string }[] = [
      ...ops.linkStudents.map((x) => ({
        kind: "student" as const,
        extId: x.mbId,
        ogcId: x.learner,
      })),
      ...ops.linkGuardians.map((x) => ({
        kind: "guardian" as const,
        extId: x.mbId,
        ogcId: x.guardian,
      })),
    ];
    if (B.data.apply) {
      const ask = async (kind: string, payload: Record<string, unknown>) => {
        const r = await d!.request(grant, caller.ctx.orgId, kind, payload).catch(() => null);
        if (r && r.status === 200) queued++;
        else failed++;
        return r && r.status === 200 ? ((r.body as { id?: string }).id ?? null) : null;
      };
      const inTime = () => Date.now() - started < BUDGET_MS;
      for (const x of ops.createLearners) {
        if (!inTime()) break;
        const id = await ask("add_person", {
          role: "learner",
          name: x.name,
          ...(x.email ? { email: x.email } : {}),
        });
        if (id) links.push({ kind: "student", extId: x.mbId, ogcId: id });
      }
      for (const x of ops.createGuardians) {
        if (!inTime()) break;
        const id = await ask("add_person", {
          role: "guardian",
          name: x.name,
          email: x.email,
          learners: x.learners,
        });
        if (id) links.push({ kind: "guardian", extId: x.mbId, ogcId: id });
      }
      for (const x of ops.claims) {
        if (!inTime()) break;
        await ask("claim_guardian", x);
      }
      for (const x of ops.enrol) {
        if (!inTime()) break;
        await ask("add_to_class_many", x);
      }
      more = !inTime();
    }
    const out: StudentsPlan = {
      at: new Date(caller.now()).toISOString(),
      applied: B.data.apply,
      readAt: read.at,
      ...plan,
      toVerify,
      toConsent,
      queued,
      failed,
      more,
    };
    return caller.write<unknown>(
      "POST /v1/school/managebac/students",
      { apply: B.data.apply },
      async (tx) => {
        if (B.data.apply) {
          const org = caller.ctx.orgId;
          const now = new Date(caller.now());
          const by = caller.ctx.principalId;
          for (const l of links)
            await tx
              .insertInto("k12_ext")
              .values({ org_id: org, kind: l.kind, ext_id: l.extId, ogc_id: l.ogcId })
              .onConflict((oc) => oc.doNothing())
              .execute();
          for (const p of ops.profiles) {
            const v = {
              birthday: p.s.birthday,
              gender: p.s.gender,
              student_no: p.s.studentNo,
              mb_photo: p.s.photo ?? null,
              updated_by: by,
              updated_at: now,
            };
            await tx
              .insertInto("k12_student")
              .values({
                org_id: org,
                learner_id: p.learner,
                joined_on: null,
                mb_consent_at: null,
                ...v,
              })
              .onConflict((oc) => oc.columns(["org_id", "learner_id"]).doUpdateSet(v))
              .execute();
          }
          for (let i = 0; i < ops.enrolments.length; i += 500)
            await tx
              .insertInto("k12_enrolment")
              .values(
                ops.enrolments.slice(i, i + 500).map((e) => ({
                  org_id: org,
                  learner_id: e.learner,
                  year_id: e.year,
                  grade_id: e.grade,
                  created_by: by,
                  created_at: now,
                })),
              )
              .onConflict((oc) => oc.doNothing())
              .execute();
          for (const ph of ops.phones)
            await tx
              .insertInto("k12_guardian_phone")
              .values({ org_id: org, guardian: ph.guardian, phone: ph.phone, updated_at: now })
              // a number the school typed is never overwritten by ManageBac
              .onConflict((oc) =>
                oc
                  .columns(["org_id", "guardian"])
                  .doUpdateSet({ phone: ph.phone, updated_at: now })
                  .where("k12_guardian_phone.source", "=", "managebac"),
              )
              .execute();
          for (const h of ops.homeroomMembers)
            await tx
              .insertInto("k12_homeroom_member")
              .values({
                org_id: org,
                year_id: h.year,
                learner_id: h.learner,
                homeroom_id: h.homeroom,
              })
              .onConflict((oc) => oc.doNothing())
              .execute();
        }
        return {
          status: 200,
          body: { ok: true, students: out },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-students" },
            outcome: "allowed" as const,
            after: {
              apply: B.data.apply,
              queued,
              failed,
              profiles: out.records.students,
              enrolments: out.records.enrolments,
            },
          },
        };
      },
    );
  });

  // 3. Another staff member verifies the ManageBac parents' links (D-14), a part at a time
  app.secured("POST", "/v1/school/managebac/students/verify", async (caller, req, reply) => {
    if (await gate(caller, reply, false)) return;
    const started = Date.now();
    const grant = grantOf(req.headers);
    // the links OGC expects (ManageBac parent → child, both in OGC) and has not mirrored yet: the
    // staff member who verifies need not be the org admin, so no directory state is read
    const pending = await caller.tenant(async (tx) => {
      const ext = await tx
        .selectFrom("k12_ext")
        .select(["kind", "ext_id", "ogc_id"])
        .where("source", "=", "managebac")
        .where("kind", "in", ["student", "guardian"])
        .execute();
      const student = new Map(
        ext.filter((x) => x.kind === "student").map((x) => [x.ext_id, x.ogc_id]),
      );
      const guardian = new Map(
        ext.filter((x) => x.kind === "guardian").map((x) => [x.ext_id, x.ogc_id]),
      );
      const linked = new Set(
        (
          await tx
            .selectFrom("guardian_link")
            .select(["guardian_principal_id", "learner_id"])
            .execute()
        ).map((l) => `${l.guardian_principal_id}|${l.learner_id}`),
      );
      const learners = new Set(
        (await tx.selectFrom("learner").select("id").execute()).map((l) => l.id),
      );
      const parents = await tx
        .selectFrom("k12_mb_stage")
        .select("data")
        .where("kind", "=", "parent")
        .execute();
      const out: { guardian: string; learner: string }[] = [];
      for (const p of parents) {
        const x = (typeof p.data === "string" ? JSON.parse(p.data) : p.data) as MbParent;
        const g = guardian.get(x.id);
        if (!g) continue;
        for (const c of x.children) {
          const l = student.get(c.id);
          if (l && learners.has(l) && !linked.has(`${g}|${l}`))
            out.push({ guardian: g, learner: l });
        }
      }
      return out;
    });
    // The kernel lets only a holder of guardian.verify for the whole school verify (the school's
    // administrators; staff hold it for their center only) and never the parent themself. OGC adds
    // the owner's rule (25/12): not the person who imported the parents.
    const dir = await d!.state(grant, caller.ctx.orgId, []);
    if (dir === "denied")
      return reply.send({
        ok: true,
        step: { done: 0, left: pending.length, failed: 0, reason: "needs_admin" },
      });
    if (!dir) return reply.code(503).send({ ok: false, reason: "iios_unavailable" });
    const claim = new Map(dir.claims.map((c) => [`${c.guardian}|${c.learner}`, c]));
    // verified in the kernel, waiting for the queue to copy it into OGC: nothing to do
    const todo = pending.filter((c) => !claim.get(`${c.guardian}|${c.learner}`)?.verifiedAt);
    const mine = todo.filter(
      (c) => claim.get(`${c.guardian}|${c.learner}`)?.claimedBy === caller.ctx.principalId,
    );
    const others = todo.filter((c) => !mine.includes(c));
    const r: StudentsStepResult = { done: 0, left: todo.length, failed: 0 };
    let denied = 0;
    for (const c of others) {
      if (Date.now() - started > BUDGET_MS) break;
      const v = await d!
        .verifyGuardian(
          grant,
          caller.ctx.orgId,
          c.guardian,
          c.learner,
          "ManageBac: parent in the school's records",
        )
        .catch(() => null);
      const body = v && v.status !== 200 ? (v.body as { code?: string }) : undefined;
      if (v?.status === 200) {
        r.done++;
        r.left--;
        denied = 0;
      } else {
        r.failed++;
        // refused again and again with nothing verified: the verifier lacks the capability
        if (body?.code === "AZ_DENIED" && ++denied >= 3 && !r.done) {
          r.reason = "needs_admin";
          break;
        }
      }
    }
    if (!r.reason && mine.length && r.left === mine.length) r.reason = "self_verify";
    return reply.send({ ok: true, step: r });
  });

  // 4. The parent's consent, from the school's enrolment records (ADR-050), once per student
  app.secured("POST", "/v1/school/managebac/students/consent", async (caller, req, reply) => {
    if (await gate(caller, reply, false)) return;
    if (!d!.recordConsent) return reply.code(501).send({ ok: false, reason: "not_configured" });
    const started = Date.now();
    const grant = grantOf(req.headers);
    const dpa = (await dpaOf(caller))!;
    const todo = await caller.tenant(async (tx) => {
      const rows = await sql<{ learner_id: string; ext_id: string }>`
        select s.learner_id, e.ext_id from k12_student s
          join k12_ext e on e.source = 'managebac' and e.kind = 'student' and e.ogc_id = s.learner_id
         where s.mb_consent_at is null order by s.learner_id`.execute(tx);
      const parents = await tx
        .selectFrom("k12_mb_stage")
        .select("data")
        .where("kind", "=", "parent")
        .execute();
      const nameOf = new Map<string, string>();
      for (const p of parents) {
        const x = (typeof p.data === "string" ? JSON.parse(p.data) : p.data) as MbParent;
        for (const c of x.children) if (!nameOf.has(c.id)) nameOf.set(c.id, x.name);
      }
      return rows.rows.map((r) => ({
        learner: r.learner_id,
        guardianName: nameOf.get(r.ext_id) ?? "",
      }));
    });
    const r: StudentsStepResult = { done: 0, left: todo.length, failed: 0 };
    const recorded: string[] = [];
    for (const t of todo) {
      if (Date.now() - started > BUDGET_MS) break;
      if (!t.guardianName) {
        r.failed++;
        continue;
      }
      const v = await d!.recordConsent!(grant, caller.ctx.orgId, {
        learner: t.learner,
        method: "other",
        guardianName: t.guardianName,
        note: `ManageBac enrolment records · agreement ${dpa.version}`.slice(0, 200),
      }).catch(() => null);
      if (v?.status === 200) {
        recorded.push(t.learner);
        r.done++;
        r.left--;
      } else r.failed++;
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/students/consent",
      { n: recorded.length },
      async (tx) => {
        if (recorded.length)
          await tx
            .updateTable("k12_student")
            .set({ mb_consent_at: new Date(caller.now()) })
            .where("learner_id", "in", recorded)
            .execute();
        return {
          status: 200,
          body: { ok: true, step: r },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-students-consent" },
            outcome: "allowed" as const,
            after: { recorded: recorded.length, version: dpa.version },
          },
        };
      },
    );
  });
}
