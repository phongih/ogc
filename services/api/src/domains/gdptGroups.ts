/*
 * HB-3 (owner 29/12, from SNA's screen: "No homeroom to show"): the groups a GDPT year's learners
 * are rated and reported in. An integrated school's MOET programme (THCS / THPT next to IB) has
 * subject classes and enrolments, but its students' homerooms belong to the IB year. So a GDPT
 * year's learners are grouped:
 *  1. by the year's own homerooms ("homeroom");
 *  2. else by their homeroom in another current year — its form teacher is their GVCN here too
 *     ("borrowed": the members enrolled in the GDPT year);
 *  3. else by grade ("grade": coordinators and the academic manager only).
 * Who: a group's form teacher; the programme's coordinator, the academic manager and the
 * school's administrators for every group (QA reads).
 */
import { sql } from "kysely";
import type { TenantTx } from "../db.js";
import type { Caller } from "../server.js";
import { academicScope, type AcademicScope } from "./academicScope.js";
import type { Me } from "./contactBook.js";

export type GroupKind = "homeroom" | "borrowed" | "grade";
export interface Group {
  /** a homeroom's id, "b:<homeroom>:<year>" or "g:<grade>:<year>" */
  id: string;
  kind: GroupKind;
  name: string;
  yearId: string;
  programmeId: string;
  programme: string;
  preset: string;
  teacherId: string | null;
  teacher: string | null;
  members: string[];
}

export type GdptYear = { id: string; programme_id: string; preset: string; programme: string };

/** every group of a year (no permission check) */
export async function groupsOfYear(tx: TenantTx, y: GdptYear): Promise<Group[]> {
  const enrolled = (
    await sql<{ learner_id: string; grade_id: string; grade: string; number: number }>`
      select e.learner_id, e.grade_id, gr.label as grade, gr.number
        from k12_enrolment e join k12_grade gr on gr.id = e.grade_id
        join learner l on l.id = e.learner_id
       where e.year_id = ${y.id}
       order by gr.number, l.display_name`.execute(tx)
  ).rows;
  const own = (
    await sql<{
      id: string;
      name: string;
      teacher_id: string | null;
      teacher: string | null;
      learner_id: string | null;
    }>`
      select h.id, h.name, h.teacher_id, t.name as teacher, m.learner_id
        from k12_homeroom h left join teacher t on t.id = h.teacher_id
        left join k12_homeroom_member m on m.homeroom_id = h.id
        left join learner l on l.id = m.learner_id
       where h.year_id = ${y.id}
       order by h.name, l.display_name`.execute(tx)
  ).rows;
  const groups = new Map<string, Group>();
  const base = {
    yearId: y.id,
    programmeId: y.programme_id,
    programme: y.programme,
    preset: y.preset,
  };
  for (const r of own) {
    const g =
      groups.get(r.id) ??
      groups
        .set(r.id, {
          ...base,
          id: r.id,
          kind: "homeroom",
          name: r.name,
          teacherId: r.teacher_id,
          teacher: r.teacher,
          members: [],
        })
        .get(r.id)!;
    if (r.learner_id) g.members.push(r.learner_id);
  }
  const placed = new Set(own.flatMap((r) => (r.learner_id ? [r.learner_id] : [])));
  const rest = enrolled.filter((e) => !placed.has(e.learner_id));
  if (rest.length && y.preset.startsWith("gdpt_")) {
    const other = (
      await sql<{
        id: string;
        name: string;
        teacher_id: string | null;
        teacher: string | null;
        learner_id: string;
      }>`
        select h.id, h.name, h.teacher_id, t.name as teacher, m.learner_id
          from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
          join k12_year oy on oy.id = h.year_id and oy.is_current and oy.id <> ${y.id}
          left join teacher t on t.id = h.teacher_id
         where m.learner_id = any(${rest.map((r) => r.learner_id)}::text[])
         order by h.name`.execute(tx)
    ).rows;
    for (const r of other) {
      if (placed.has(r.learner_id)) continue;
      const id = `b:${r.id}:${y.id}`;
      const g =
        groups.get(id) ??
        groups
          .set(id, {
            ...base,
            id,
            kind: "borrowed",
            name: r.name,
            teacherId: r.teacher_id,
            teacher: r.teacher,
            members: [],
          })
          .get(id)!;
      g.members.push(r.learner_id);
      placed.add(r.learner_id);
    }
    for (const e of rest) {
      if (placed.has(e.learner_id)) continue;
      const id = `g:${e.grade_id}:${y.id}`;
      const g =
        groups.get(id) ??
        groups
          .set(id, {
            ...base,
            id,
            kind: "grade",
            name: e.grade,
            teacherId: null,
            teacher: null,
            members: [],
          })
          .get(id)!;
      g.members.push(e.learner_id);
    }
  }
  return [...groups.values()];
}

/** the groups the caller works with, of the given years */
export async function groupsFor(
  tx: TenantTx,
  c: Caller,
  me: Me | null,
  years: GdptYear[],
  sc?: AcademicScope,
): Promise<Group[]> {
  const scope = sc ?? (await academicScope(tx, c));
  const out: Group[] = [];
  for (const y of years) {
    const academic = scope.all || !!scope.qa || scope.programmes.has(y.programme_id);
    for (const g of await groupsOfYear(tx, y))
      if (academic || (!!me?.teacherId && g.teacherId === me.teacherId)) out.push(g);
  }
  return out;
}

/** may the caller write for this group (rate, comment)? QA only reads */
export function writesGroup(sc: AcademicScope, me: Me | null, g: Group): boolean {
  return (
    sc.all || sc.programmes.has(g.programmeId) || (!!me?.teacherId && g.teacherId === me.teacherId)
  );
}
