/*
 * K12-C1 (owner 30/12): the school's classes as cards and rows, after ManageBac's "Browse All
 * Classes" and EduOS's class cards (screenshots only): programme, subject group, grade, year,
 * teachers, students, units, tasks, period attendance. School side only: staff and teachers see
 * every class (as in ManageBac); a class's names of students never appear here.
 */
import { sql } from "kysely";
import type { SchoolClassList, SchoolClassRow } from "@ogc/contracts";
import type { Api, Caller } from "../server.js";

export function registerSchoolClasses(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/school/classes", async (caller, req, reply) => {
    if (!["staff", "teacher"].includes(caller.ctx.role) || !(await isK12(caller)))
      return reply.code(404).send({ error: "not_found" });
    const range = (req.query as { range?: string }).range === "all" ? "all" : "current";
    const since = new Date(caller.now() + 7 * 3600_000 - 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const out = await caller.tenant(async (tx): Promise<SchoolClassList> => {
      const rows = (
        await sql<{
          class_id: string;
          name: string;
          mb_id: string | null;
          programme_id: string;
          programme: string;
          preset: string;
          subject: string;
          grp: string;
          grade: string | null;
          grade_no: number | null;
          year: string;
          current: boolean;
          main: string | null;
          main_pid: string | null;
          students: number;
          units: number;
          tasks: number;
          summative: number;
          att_n: number;
          att_ok: number;
        }>`
          select k.class_id, c.name,
                 (select e.ext_id from k12_ext e
                   where e.source = 'managebac' and e.kind = 'class' and e.ogc_id = k.class_id limit 1) as mb_id,
                 g.id as programme_id, g.name as programme, g.preset,
                 s.name as subject, coalesce(nullif(s.group_name, ''), '') as grp,
                 gr.label as grade, gr.number as grade_no, y.label as year, y.is_current as current,
                 t.name as main, t.principal_id as main_pid,
                 (select count(*) from roster r where r.class_id = k.class_id)::int as students,
                 (select count(*) from k12_class_course cc join k12_unit u on u.course_ref = cc.course_ref
                   where cc.class_id = k.class_id and u.archived_at is null
                     and (u.source = 'ogc'
                          or not exists (select 1 from k12_unit_class x where x.unit_id = u.id)
                          or exists (select 1 from k12_unit_class x where x.unit_id = u.id and x.class_id = k.class_id)))::int as units,
                 (select count(*) from k12_task tk where tk.class_id = k.class_id)::int as tasks,
                 (select count(*) from k12_task tk where tk.class_id = k.class_id and tk.kind = 'summative')::int as summative,
                 (select count(*) from k12_mb_class_attendance a
                   where a.class_id = k.class_id and a.on_date >= ${since}::date)::int as att_n,
                 (select count(*) from k12_mb_class_attendance a
                   where a.class_id = k.class_id and a.on_date >= ${since}::date
                     and a.mark in ('present', 'late'))::int as att_ok
            from k12_class k
            join class c on c.id = k.class_id
            join k12_year y on y.id = k.year_id
            join k12_programme g on g.id = y.programme_id
            join k12_subject s on s.id = k.subject_id
            left join k12_grade gr on gr.id = k.grade_id
            left join teacher t on t.id = c.teacher_id
           where ${range === "current" ? sql`y.is_current` : sql`true`}
           order by g.sort, g.name, gr.number nulls last, s.name, c.name`.execute(tx)
      ).rows;
      const co = rows.length
        ? (
            await sql<{
              class_id: string;
              name: string;
              role: SchoolClassRow["teachers"][number]["role"];
              pid: string | null;
            }>`
              select x.class_id, t.name, x.role, t.principal_id as pid
                from k12_class_teacher x join teacher t on t.id = x.teacher_id
               where x.class_id in (${sql.join(rows.map((r) => r.class_id))})
               order by t.name`.execute(tx)
          ).rows
        : [];
      const me = caller.ctx.principalId;
      return {
        range,
        classes: rows.map((r): SchoolClassRow => {
          const others = co.filter((x) => x.class_id === r.class_id);
          return {
            classId: r.class_id,
            name: r.name,
            mbId: r.mb_id,
            programme: { id: r.programme_id, name: r.programme, preset: r.preset },
            subject: r.subject,
            group: r.grp,
            grade: r.grade,
            year: r.year,
            current: r.current,
            teachers: [
              ...(r.main ? [{ name: r.main, role: "teacher" as const }] : []),
              ...others.map((x) => ({ name: x.name, role: x.role })),
            ],
            students: r.students,
            units: r.units,
            tasks: r.tasks,
            summative: r.summative,
            attendance: r.att_n ? Math.round((r.att_ok / r.att_n) * 1000) / 10 : null,
            mine: r.main_pid === me || others.some((x) => x.pid === me),
          };
        }),
      };
    });
    return out;
  });
}
