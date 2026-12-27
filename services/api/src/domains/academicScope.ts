/*
 * K12-R-1 (owner 25/12): who may change what in a K-12 school's academic structure.
 *
 *  - staff with school:manage (the school's administrators, as before) and the academic manager:
 *    every programme, and the school-wide steps (years, terms, holidays, enrolment, promotion,
 *    programmes, ManageBac);
 *  - a coordinator: their programme only (a MOET coordinator: every GDPT 2018 programme) —
 *    subjects, grades, standards, subject classes, homerooms, bell schedules, timetables, sessions;
 *  - anyone else: nothing.
 * Teachers keep what they had (reading the structure, their own classes).
 */
import { sql } from "kysely";
import { authorize } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Caller } from "../server.js";

export interface AcademicScope {
  /** every programme, and the school-wide steps */
  all: boolean;
  /** the academic manager (appoints coordinators) or the school's administrator */
  manager: boolean;
  /** the programmes a coordinator holds (all of them when `all`) */
  programmes: Set<string>;
  /** QA-0: holds the QA role (reads every programme's compliance, changes nothing) */
  qa?: boolean;
  /** CP-1: the subjects or subject groups the caller leads (Subject Lead), by programme */
  leads?: { programmeId: string; subjectId: string | null; group: string | null }[];
}

/**
 * CP-1: may the caller change this subject's own planning material (criteria, unit feedback)?
 * Its programme's coordinator (and the manager, the administrators), or its Subject Lead.
 */
export function leadsSubject(
  sc: AcademicScope,
  s: { id: string; programme_id: string; group_name: string },
): boolean {
  if (sc.programmes.has(s.programme_id)) return true;
  const g = s.group_name.trim().toLowerCase();
  return (sc.leads ?? []).some(
    (l) =>
      l.programmeId === s.programme_id &&
      (l.subjectId ? l.subjectId === s.id : !!g && l.group!.trim().toLowerCase() === g),
  );
}

export const NO_SCOPE: AcademicScope = { all: false, manager: false, programmes: new Set() };

/** What the caller may change; read in the caller's transaction. */
export async function academicScope(tx: TenantTx, c: Caller): Promise<AcademicScope> {
  const admin =
    c.ctx.role === "staff" && authorize(c.ctx, "school:manage", { orgId: c.ctx.orgId }).allow;
  if (c.ctx.role !== "staff" && c.ctx.role !== "teacher") return NO_SCOPE;
  const rows = await tx
    .selectFrom("k12_position")
    .select(["kind", "programme_id", "moet", "subject_id", "subject_group"])
    .where("principal_id", "=", c.ctx.principalId)
    .where("ended_at", "is", null)
    .execute();
  const manager = admin || rows.some((r) => r.kind === "academic_manager");
  const qa = rows.some((r) => r.kind === "qa");
  // a QA role gives no programme to change
  const coord = rows.filter((r) => r.kind === "coordinator");
  const all = admin || manager;
  const ids = new Set<string>();
  if (all || coord.length) {
    const progs = await tx.selectFrom("k12_programme").select(["id", "preset"]).execute();
    for (const p of progs) {
      if (all) ids.add(p.id);
      else if (coord.some((r) => r.programme_id === p.id)) ids.add(p.id);
      else if (coord.some((r) => r.moet) && p.preset.startsWith("gdpt")) ids.add(p.id);
    }
  }
  const leads = rows
    .filter((r) => r.kind === "subject_lead" && r.programme_id)
    .map((r) => ({
      programmeId: r.programme_id!,
      subjectId: r.subject_id,
      group: r.subject_group,
    }));
  return { all, manager, programmes: ids, qa, ...(leads.length ? { leads } : {}) };
}

/** The programme of a resource, for the scope check (undefined: not found). */
export const programmeOf = {
  year: async (tx: TenantTx, id: string) =>
    (await tx.selectFrom("k12_year").select("programme_id").where("id", "=", id).executeTakeFirst())
      ?.programme_id,
  subject: async (tx: TenantTx, id: string) =>
    (
      await tx
        .selectFrom("k12_subject")
        .select("programme_id")
        .where("id", "=", id)
        .executeTakeFirst()
    )?.programme_id,
  standard: async (tx: TenantTx, id: string) =>
    (
      await sql<{ programme_id: string }>`
        select s.programme_id from k12_standard d join k12_subject s on s.id = d.subject_id
         where d.id = ${id}`.execute(tx)
    ).rows[0]?.programme_id,
  homeroom: async (tx: TenantTx, id: string) =>
    (
      await sql<{ programme_id: string }>`
        select y.programme_id from k12_homeroom h join k12_year y on y.id = h.year_id
         where h.id = ${id}`.execute(tx)
    ).rows[0]?.programme_id,
  timetable: async (tx: TenantTx, id: string) =>
    (
      await sql<{ programme_id: string }>`
        select y.programme_id from k12_timetable t join k12_year y on y.id = t.year_id
         where t.id = ${id}`.execute(tx)
    ).rows[0]?.programme_id,
  /** a subject class: the programme of the year it is attached to (none: anyone in scope) */
  klass: async (tx: TenantTx, id: string) =>
    (
      await sql<{ programme_id: string }>`
        select y.programme_id from k12_class k join k12_year y on y.id = k.year_id
         where k.class_id = ${id}`.execute(tx)
    ).rows[0]?.programme_id,
};

/**
 * K12-R-2: the subject classes of the caller's programmes (a coordinator, or the academic manager
 * who holds no school:manage: every attached class). Empty for anyone else.
 */
export async function scopeClasses(tx: TenantTx, c: Caller): Promise<Set<string>> {
  const sc = await academicScope(tx, c);
  if (!sc.programmes.size) return new Set();
  const rows = await sql<{ class_id: string }>`
    select k.class_id from k12_class k join k12_year y on y.id = k.year_id
     where y.programme_id = any(${[...sc.programmes]}::uuid[])`.execute(tx);
  return new Set(rows.rows.map((r) => r.class_id));
}

/** K12-R-2: the class belongs to a programme the caller coordinates (or manages). */
export async function coversClass(tx: TenantTx, c: Caller, classId: string): Promise<boolean> {
  if (c.ctx.role !== "staff" && c.ctx.role !== "teacher") return false;
  const p = await programmeOf.klass(tx, classId);
  if (!p) return false;
  return (await academicScope(tx, c)).programmes.has(p);
}
