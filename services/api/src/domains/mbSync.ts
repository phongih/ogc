/*
 * K12-MB-sync (owner 25/12): ManageBac → OGC every night, for the schools that turn it on.
 *
 * The sync runs the same routes the school's administrator presses in the ManageBac tab, in
 * process, as the system actor `svc-managebac` (IIOS accepts it on the directory state, queued
 * changes of the sync's kinds and consent from the school's records — never on a parent's
 * verification, which stays with a person, D-14). Each call is audited under that actor.
 *
 * Owner's choices: structure, teachers, classes, homerooms, students and parents; timetables, and
 * (K12-MB-4) units with their planner and each class's coursework, read only;
 * sessions generated again when a timetable changed (sessions already used stay); students
 * ManageBac no longer has leave (sign-in closed, out of their classes, data kept); new students'
 * consent recorded from the school's enrolment records with the agreement in force.
 *
 * Guards: nothing about students without a recorded agreement (the routes refuse); a reading
 * that lost more than 15 % of the linked students lets nobody go (a ManageBac glitch looks the
 * same as a mass departure); one run per school at a time; at most one night run a day.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type {
  AttendanceRead,
  BehaviourRead,
  ClassAttendanceRead,
  GradesRead,
  IiosGrantedContext,
  MbSyncRun,
  StudentsPlan,
  StudentsRead,
  TasksRead,
  UnitsRead,
} from "@ogc/contracts";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { IiosClient } from "../iios.js";
import type { Api } from "../server.js";

export const SERVICE_GRANT = "service:managebac-sync";
export const SERVICE_SUB = "svc-managebac";
const VN = 7 * 3_600_000;
const vnDay = (t: number) => new Date(t + VN).toISOString().slice(0, 10);

export interface MbSyncDeps {
  app: Api;
  db: Db;
  iios?: IiosClient;
  now?: () => number;
  /** waits between passes, for the directory queue (tests: 0) */
  pauseMs?: number;
  log?: (m: string) => void;
}

const running = new Set<string>();
export const isSyncRunning = (orgId: string) => running.has(orgId);

const ctxOf = (orgId: string): IiosGrantedContext => ({
  clientId: "ogc",
  orgId,
  principalId: SERVICE_SUB,
  role: "staff",
  purpose: "managebac-sync",
  orgAdmin: true,
  requestId: randomUUID(),
  grantRef: "service",
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});

/** One run for one school. Returns the run (also kept in k12_mb_connection.last_sync). */
export async function runMbSync(
  d: MbSyncDeps,
  orgId: string,
  trigger: MbSyncRun["trigger"],
): Promise<MbSyncRun | null> {
  if (running.has(orgId)) return null;
  running.add(orgId);
  const now = d.now ?? Date.now;
  const run: MbSyncRun = {
    startedAt: new Date(now()).toISOString(),
    finishedAt: null,
    trigger,
    ok: true,
    steps: [],
  };
  const scope = { orgId, principalId: SERVICE_SUB, requestId: randomUUID() };
  const tenant = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(d.db, scope, fn);
  const save = () =>
    tenant((tx) =>
      tx
        .updateTable("k12_mb_connection")
        .set({ last_sync: JSON.stringify(run) })
        .execute(),
    );
  const call = async (method: "GET" | "POST", url: string, body: unknown = {}) => {
    const r = await d.app.runService(method, url, ctxOf(orgId), SERVICE_GRANT, body);
    const b = (r.body ?? {}) as Record<string, unknown>;
    if (r.status !== 200 || b.ok === false) {
      const reason = String(b.reason ?? b.error ?? `HTTP ${r.status}`);
      throw new Error(`${url.replace("/v1/school/managebac", "")}: ${reason}`);
    }
    return b;
  };
  const step = async (name: string, fn: () => Promise<string>, optional = false) => {
    try {
      run.steps.push({ step: name, ok: true, detail: await fn() });
    } catch (e) {
      const msg = String((e as Error).message ?? e).slice(0, 200);
      run.steps.push({ step: name, ok: false, detail: msg });
      if (!optional) throw e;
      run.ok = false;
    }
  };
  const pause = () => new Promise((ok) => setTimeout(ok, d.pauseMs ?? 4 * 60_000));
  try {
    await save();
    await step("structure", async () => {
      await call("POST", "/v1/school/managebac/structure", { apply: true });
      return "years, terms, holidays, subjects";
    });
    const center = await tenant((tx) =>
      tx.selectFrom("center").select("id").orderBy("name").executeTakeFirst(),
    );
    const people = async () => {
      const b = (await call("POST", "/v1/school/managebac/people", {
        apply: true,
        ...(center ? { center: center.id } : {}),
      })) as { people?: { queued?: number; unassigned?: { count: number } } };
      // MB-2i (owner 27/12): people who teach no class are never invited here, only counted
      const waiting = b.people?.unassigned?.count ?? 0;
      return `${b.people?.queued ?? 0} requests queued${waiting ? `; ${waiting} new ManageBac people wait for a role` : ""}`;
    };
    await step("teachers, classes, homerooms", people);
    const hasDpa = !!(await tenant((tx) =>
      tx.selectFrom("k12_dpa").select("id").executeTakeFirst(),
    ));
    let read: StudentsRead | null = null;
    const students = async () => {
      let p: StudentsPlan | undefined;
      let queued = 0;
      for (let i = 0; i < 40; i++) {
        p = (
          (await call("POST", "/v1/school/managebac/students", { apply: true })) as {
            students: StudentsPlan;
          }
        ).students;
        queued += p.queued;
        if (!p.more) break;
      }
      return `${queued} requests queued · ${p?.records.students ?? 0} profiles · ${p?.roster.learners ?? 0} into classes`;
    };
    if (hasDpa) {
      await step("read students and parents", async () => {
        let next: StudentsRead["next"] = null;
        for (let i = 0; i < 500; i++) {
          read = (
            (await call("POST", "/v1/school/managebac/students/read", { next })) as {
              read: StudentsRead;
            }
          ).read;
          next = read.next;
          if (!next) break;
        }
        if (next) throw new Error("reading did not finish");
        const r = read as StudentsRead | null;
        return `${r?.counts.students ?? 0} students · ${r?.counts.parents ?? 0} parents`;
      });
      await step("students and parents (1)", students);
    }
    // the directory queue applies what was queued, then the second pass attaches it
    await pause();
    await step("teachers, classes, homerooms (2)", people);
    if (hasDpa) {
      await step("students and parents (2)", students);
      await pause();
      await step("students and parents (3)", students);
      await step("consent from the enrolment records", async () => {
        let done = 0;
        for (let i = 0; i < 100; i++) {
          const s = (
            (await call("POST", "/v1/school/managebac/students/consent")) as {
              step: { done: number; left: number };
            }
          ).step;
          done += s.done;
          if (!s.left || !s.done) break;
        }
        return `${done} recorded`;
      });
      await step("students who left", () => leavers(d, orgId, tenant), true);
      // IB-1: homeroom, CAS and PP advisors from the staged students (OGC's own stay)
      await step(
        "advisors",
        async () => {
          const a = (
            (await call("POST", "/v1/school/managebac/advisors", {})) as {
              advisors: { set: number; kept: number; removed: number; unmapped: number };
            }
          ).advisors;
          return `${a.set} advisors set · ${a.kept} kept as set in OGC${a.removed ? ` · ${a.removed} removed` : ""}${a.unmapped ? ` · ${a.unmapped} teachers not in OGC` : ""}`;
        },
        true,
      );
    }
    // timetables: changed ones get their sessions generated again (used sessions stay)
    const slotsHash = () =>
      tenant(
        async (tx) =>
          new Map(
            (
              await sql<{ id: string; h: string; generated: boolean }>`
              select t.id, md5(coalesce(string_agg(s.day || ':' || s.period_id || ':' || s.class_id || ':' || coalesce(s.room, ''), ',' order by s.day, s.period_id, s.class_id), '')) as h,
                     t.generated_at is not null as generated
                from k12_timetable t left join k12_slot s on s.timetable_id = t.id
               where t.label = 'ManageBac' group by t.id, t.generated_at`.execute(tx)
            ).rows.map((r) => [r.id, r]),
          ),
      );
    const before = await slotsHash();
    await step("timetables", async () => {
      let offset: number | null = 0;
      let slots = 0;
      for (let i = 0; i < 200 && offset !== null; i++) {
        const r = (await call("POST", "/v1/school/managebac/timetable", { offset })) as {
          timetable: { next: number | null; slots: number };
        };
        const t: { next: number | null; slots: number } = r.timetable;
        slots += t.slots;
        offset = t.next;
      }
      return `${slots} lessons placed`;
    });
    await step("sessions", async () => {
      const after = await slotsHash();
      let regenerated = 0;
      for (const [id, a] of after) {
        if (!a.generated || before.get(id)?.h === a.h) continue;
        await call("POST", "/v1/school/timetable/generate", { timetable: id });
        regenerated++;
      }
      return regenerated
        ? `${regenerated} timetables changed: sessions generated again`
        : "no timetable changed";
    });
    // K12-MB-4: units (with their planner) and coursework — a failure here keeps the rest
    await step(
      "units",
      async () => {
        let next: UnitsRead["next"] = null;
        let u: UnitsRead | null = null;
        let planners = 0;
        for (let i = 0; i < 400; i++) {
          u = ((await call("POST", "/v1/school/managebac/units", { next })) as { units: UnitsRead })
            .units;
          planners += u.details;
          next = u.next;
          if (!next) break;
        }
        if (next) throw new Error("reading did not finish");
        const archived = u?.archived;
        return `${planners} planners read${archived ? ` · ${archived} archived` : archived === null ? " · archiving held (too many missing)" : ""}`;
      },
      true,
    );
    await step(
      "coursework",
      async () => {
        let offset: number | null = 0;
        let tasks = 0;
        let unread = 0;
        for (let i = 0; i < 400 && offset !== null; i++) {
          const t: TasksRead = (
            (await call("POST", "/v1/school/managebac/tasks", { offset })) as { tasks: TasksRead }
          ).tasks;
          tasks += t.tasks;
          unread += t.unread;
          offset = t.next;
        }
        return `${tasks} tasks${unread ? ` · ${unread} classes not read` : ""}`;
      },
      true,
    );
    // K12-3a: the gradebooks (read only; results entered in OGC are kept)
    await step(
      "grades",
      async () => {
        let offset: number | null = 0;
        let results = 0;
        let unread = 0;
        for (let i = 0; i < 1000 && offset !== null; i++) {
          const g: GradesRead = (
            (await call("POST", "/v1/school/managebac/grades", { offset })) as {
              grades: GradesRead;
            }
          ).grades;
          results += g.results;
          unread += g.unread;
          offset = g.next;
        }
        return `${results} results${unread ? ` · ${unread} class-terms not read` : ""}`;
      },
      true,
    );
    // SP-2a: homeroom attendance — from the year's start the first time, then the last two weeks
    await step(
      "attendance",
      async () => {
        const mirrored = await tenant((tx) =>
          tx
            .selectFrom("k12_homeroom_attendance")
            .select("homeroom_id")
            .where("source", "=", "managebac")
            .executeTakeFirst(),
        );
        const from = mirrored ? vnDay(now() - 14 * 86_400_000) : undefined;
        let offset: number | null = 0;
        let marks = 0;
        let unread = 0;
        for (let i = 0; i < 2000 && offset !== null; i++) {
          const a: AttendanceRead = (
            (await call("POST", "/v1/school/managebac/attendance", {
              offset,
              ...(from ? { from } : {}),
            })) as { attendance: AttendanceRead }
          ).attendance;
          marks += a.marks;
          unread += a.unread;
          offset = a.next;
        }
        return `${marks} homeroom marks${from ? ` since ${from}` : " since the start of the year"}${unread ? ` · ${unread} days not read` : ""}`;
      },
      true,
    );
    // SP-2b: class attendance — the last week again, then the days never read (newest first),
    // for at most 40 minutes a night: the year's backfill goes on the next nights
    await step(
      "class-attendance",
      async () => {
        const since = new Date(now()).toISOString();
        const stop = Date.now() + 40 * 60_000;
        const sum = { read: 0, marks: 0, unread: 0, left: 0 };
        for (const mode of ["recent", "backfill"] as const) {
          for (let i = 0; i < 5000 && Date.now() < stop; i++) {
            const a: ClassAttendanceRead = (
              (await call("POST", "/v1/school/managebac/class-attendance", {
                mode,
                ...(mode === "recent" ? { since } : {}),
              })) as { classAttendance: ClassAttendanceRead }
            ).classAttendance;
            sum.read += a.read;
            sum.marks += a.marks;
            sum.unread += a.unread;
            sum.left = a.left;
            if (!a.left || !a.read) break;
          }
        }
        return `${sum.read} class-days read, ${sum.marks} period marks${sum.left ? ` · ${sum.left} class-days left for the next nights` : ""}${sum.unread ? ` · ${sum.unread} not read` : ""}`;
      },
      true,
    );
    // SP-4a: behaviour notes — every note the first time, then what changed since the newest
    // change OGC has (less a day)
    await step(
      "behaviour",
      async () => {
        const last = await tenant((tx) =>
          tx
            .selectFrom("k12_mb_behaviour")
            .select((eb) => eb.fn.max("mb_updated_at").as("at"))
            .executeTakeFirst(),
        );
        const since = last?.at
          ? new Date(new Date(last.at).getTime() - 86_400_000).toISOString()
          : undefined;
        let page: number | null = 1;
        let notes = 0;
        let skipped = 0;
        for (let i = 0; i < 2000 && page !== null; i++) {
          const b: BehaviourRead = (
            (await call("POST", "/v1/school/managebac/behaviour", {
              page,
              ...(since ? { since } : {}),
            })) as { behaviour: BehaviourRead }
          ).behaviour;
          notes += b.notes;
          skipped += b.skipped;
          page = b.next;
        }
        return `${notes} behaviour notes${since ? " changed" : ""}${skipped ? ` · ${skipped} for students OGC does not have` : ""}`;
      },
      true,
    );
  } catch (e) {
    run.ok = false;
    run.error = String((e as Error).message ?? e).slice(0, 300);
    d.log?.(`managebac sync ${orgId}: ${run.error}`);
  } finally {
    run.finishedAt = new Date(now()).toISOString();
    await save().catch(() => {});
    running.delete(orgId);
  }
  return run;
}

/** Students ManageBac no longer has: out of their classes, sign-in closed, kept as "left". */
async function leavers(
  d: MbSyncDeps,
  orgId: string,
  tenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>,
): Promise<string> {
  const dir = d.iios?.directory;
  if (!dir) return "no directory";
  const { gone, linked, roster } = await tenant(async (tx) => {
    const rows = await sql<{ learner_id: string; ext_id: string }>`
      select s.learner_id, e.ext_id from k12_student s
        join k12_ext e on e.source = 'managebac' and e.kind = 'student' and e.ogc_id = s.learner_id
       where s.status = 'active'`.execute(tx);
    const seen = new Set(
      (
        await tx.selectFrom("k12_mb_stage").select("ext_id").where("kind", "=", "student").execute()
      ).map((x) => x.ext_id),
    );
    const gone = seen.size
      ? rows.rows.filter((r) => !seen.has(r.ext_id)).map((r) => r.learner_id)
      : [];
    const roster = gone.length
      ? await tx
          .selectFrom("roster")
          .select(["class_id", "learner_id"])
          .where("learner_id", "in", gone)
          .execute()
      : [];
    return { gone, linked: rows.rows.length, roster };
  });
  if (!gone.length) return "none";
  if (gone.length > Math.max(3, linked * 0.15))
    throw new Error(
      `${gone.length} of ${linked} students missing from ManageBac: nobody let go (check ManageBac)`,
    );
  const ok = (r: { status: number } | null) => r?.status === 200;
  const left: string[] = [];
  for (const l of gone) {
    // sign-in closed first; only then out of the classes and marked as left
    if (
      !ok(await dir.request(SERVICE_GRANT, orgId, "deactivate_person", { id: l }).catch(() => null))
    )
      continue;
    left.push(l);
    for (const r of roster.filter((x) => x.learner_id === l))
      await dir
        .request(SERVICE_GRANT, orgId, "remove_from_class", { class: r.class_id, learner: l })
        .catch(() => null);
  }
  if (left.length) {
    const today = vnDay((d.now ?? Date.now)());
    await tenant((tx) =>
      tx
        .updateTable("k12_student")
        .set({ status: "left", left_on: today, updated_by: SERVICE_SUB, updated_at: new Date() })
        .where("learner_id", "in", left)
        .execute(),
    );
  }
  if (left.length < gone.length)
    throw new Error(`${left.length} of ${gone.length} students let go; the others were refused`);
  return `${left.length} left`;
}

/**
 * Every 5 minutes: between 02:00 and 03:59 Viet Nam time, each K-12 school with the nightly sync
 * on whose last run is not from today runs once (one school after another).
 */
export function startMbSync(d: MbSyncDeps & { platformOrgId: string }): () => void {
  const now = d.now ?? Date.now;
  let busy = false;
  const tick = async () => {
    const t = now();
    const hour = new Date(t + VN).getUTCHours();
    if (busy || hour < 2 || hour > 3) return;
    busy = true;
    try {
      const schools = await withTenant(
        d.db,
        { orgId: d.platformOrgId, principalId: SERVICE_SUB, requestId: randomUUID() },
        (tx) =>
          tx
            .selectFrom("org_package")
            .select("customer_org")
            .where(sql<boolean>`'k12' = any(packages)`)
            .execute(),
      );
      for (const s of schools) {
        const c = await withTenant(
          d.db,
          { orgId: s.customer_org, principalId: SERVICE_SUB, requestId: randomUUID() },
          (tx) =>
            tx
              .selectFrom("k12_mb_connection")
              .select(["sync_nightly", "last_sync"])
              .executeTakeFirst(),
        );
        const last = c?.last_sync as MbSyncRun | null | undefined;
        if (!c?.sync_nightly || (last && vnDay(Date.parse(last.startedAt)) === vnDay(t))) continue;
        await runMbSync(d, s.customer_org, "night");
      }
    } catch (e) {
      d.log?.(`managebac sync: ${String((e as Error).message ?? e)}`);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), 5 * 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** The school's administrator turns the nightly sync on or off, or runs it now (in the background). */
export function registerMbSyncRoutes(
  app: Api,
  d: Omit<MbSyncDeps, "app">,
  isK12: (orgId: string, requestId: string) => Promise<boolean>,
): void {
  const admin = async (caller: Parameters<Parameters<Api["secured"]>[2]>[0]) =>
    caller.ctx.role === "staff" &&
    caller.ctx.orgAdmin === true &&
    (await isK12(caller.ctx.orgId, caller.requestId));
  app.secured("PUT", "/v1/school/managebac/sync", async (caller, req, reply) => {
    if (!(await admin(caller))) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    const nightly = (req.body as { nightly?: unknown } | null)?.nightly;
    if (typeof nightly !== "boolean") return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>("PUT /v1/school/managebac/sync", { nightly }, async (tx) => {
      const r = await tx
        .updateTable("k12_mb_connection")
        .set({ sync_nightly: nightly })
        .executeTakeFirst();
      if (!Number(r.numUpdatedRows))
        return {
          status: 409,
          body: { ok: false, reason: "not_connected" },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-sync" },
            outcome: "denied" as const,
            reason: "not_connected",
          },
        };
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "school:manage",
          resource: { step: "managebac-sync" },
          outcome: "allowed" as const,
          after: { nightly },
        },
      };
    });
  });
  app.secured("POST", "/v1/school/managebac/sync/run", async (caller, _req, reply) => {
    if (!(await admin(caller))) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    const connected = await caller.tenant((tx) =>
      tx.selectFrom("k12_mb_connection").select("org_id").executeTakeFirst(),
    );
    if (!connected) return reply.code(409).send({ ok: false, reason: "not_connected" });
    if (isSyncRunning(caller.ctx.orgId)) return reply.send({ ok: true, running: true });
    void runMbSync({ ...d, app }, caller.ctx.orgId, "manual");
    return reply.send({ ok: true, running: true });
  });
}
