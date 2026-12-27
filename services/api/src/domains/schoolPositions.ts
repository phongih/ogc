/*
 * K12-R-1 (owner 25/12): appointing the academic manager and the programme coordinators.
 * The school's administrator appoints the academic manager; the academic manager (or the
 * administrator) appoints and ends coordinators. A position goes to a teacher or a staff member of
 * the school, on top of their account; ending it keeps the record (who, when).
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { EduPackage, SchoolPosition, SchoolPositions } from "@ogc/contracts";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";

export function registerSchoolPositions(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const orgAdmin = (c: Caller) => c.ctx.role === "staff" && c.ctx.orgAdmin === true;

  app.secured("GET", "/v1/school/positions", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    return caller.tenant(async (tx): Promise<SchoolPositions> => {
      const sc = await academicScope(tx, caller);
      const people = (
        await sql<{ id: string; name: string; role: "staff" | "teacher" }>`
          select principal_id as id, display_name as name, 'staff' as role from staff_member
           where not exists (select 1 from member_removed r where r.principal_id = staff_member.principal_id)
          union all
          select coalesce(principal_id, id) as id, name, 'teacher' as role from teacher
           where not exists (select 1 from member_removed r where r.principal_id in (teacher.id, coalesce(teacher.principal_id, teacher.id)))
          order by name`.execute(tx)
      ).rows;
      const name = new Map(people.map((p) => [p.id, p.name]));
      const role = new Map(people.map((p) => [p.id, p.role]));
      const rows = await sql<{
        id: string;
        principal_id: string;
        kind: SchoolPosition["kind"];
        programme_id: string | null;
        moet: boolean;
        programme_name: string | null;
        subject_id: string | null;
        subject_name: string | null;
        subject_group: string | null;
        appointed_by: string;
        appointed_at: Date;
      }>`
        select p.id, p.principal_id, p.kind, p.programme_id, p.moet, g.name as programme_name,
               p.subject_id, s.name as subject_name, p.subject_group,
               p.appointed_by, p.appointed_at
          from k12_position p left join k12_programme g on g.id = p.programme_id
          left join k12_subject s on s.id = p.subject_id
         where p.ended_at is null
         order by p.kind, g.sort nulls first, g.name, coalesce(p.subject_group, s.name)`.execute(
        tx,
      );
      return {
        positions: rows.rows.map((r) => ({
          id: r.id,
          principalId: r.principal_id,
          name: name.get(r.principal_id) ?? r.principal_id,
          role: role.get(r.principal_id) ?? null,
          kind: r.kind,
          programmeId: r.programme_id,
          programmeName: r.programme_name,
          moet: r.moet,
          ...(r.kind === "subject_lead"
            ? {
                subjectId: r.subject_id,
                subjectName: r.subject_name,
                subjectGroup: r.subject_group,
              }
            : {}),
          appointedBy: name.get(r.appointed_by) ?? r.appointed_by,
          appointedAt: new Date(r.appointed_at).toISOString(),
        })),
        people,
        canAppointManager: orgAdmin(caller),
        canAppointCoordinators: sc.manager,
        subjectLeadProgrammes: [...sc.programmes],
      };
    });
  });

  const audit = (step: string, outcome: "allowed" | "denied", extra: object) => ({
    action: "school:manage",
    resource: { step },
    outcome,
    ...extra,
  });

  app.secured("POST", "/v1/school/positions", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({
        principal: z.string().min(1).max(64),
        kind: z.enum(["academic_manager", "coordinator", "qa", "subject_lead"]),
        programme: z.string().uuid().optional(),
        moet: z.literal(true).optional(),
        // CP-1: a Subject Lead leads one subject or one subject group of the programme
        subject: z.string().uuid().optional(),
        group: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/school/positions", b, async (tx) => {
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("position", "denied" as const, { reason }),
      });
      const sc = await academicScope(tx, caller);
      // the school's administrator appoints the academic manager and (QA-0) the QA role; the
      // academic manager the coordinators; (CP-1) a programme's coordinator its Subject Leads
      const lead = b.kind === "subject_lead";
      if (lead) {
        if (!b.programme || b.moet || !b.subject === !b.group) return no("invalid");
        if (!sc.programmes.has(b.programme)) return no("not_allowed", 403);
      } else {
        if (b.kind !== "coordinator" ? !orgAdmin(caller) : !sc.manager)
          return no("not_allowed", 403);
        if (b.subject || b.group) return no("invalid");
        if (b.kind !== "coordinator" && (b.programme || b.moet)) return no("invalid");
        if (b.kind === "coordinator" && !b.programme === !b.moet) return no("invalid");
      }
      // a teacher or a staff member of this school
      const who = await sql<{ n: number }>`
        select count(*)::int as n from (
          select principal_id as id from staff_member
          union all select coalesce(principal_id, id) from teacher
        ) x where x.id = ${b.principal}`.execute(tx);
      if (!who.rows[0]?.n) return no("not_a_member", 404);
      if (b.programme) {
        const p = await tx
          .selectFrom("k12_programme")
          .select("id")
          .where("id", "=", b.programme)
          .executeTakeFirst();
        if (!p) return no("not_found", 404);
      }
      let group: string | null = null;
      if (lead && b.subject) {
        const subj = await tx
          .selectFrom("k12_subject")
          .select("id")
          .where("id", "=", b.subject)
          .where("programme_id", "=", b.programme!)
          .executeTakeFirst();
        if (!subj) return no("not_found", 404);
      }
      if (lead && b.group) {
        // the group as the programme's subjects spell it
        const g = await tx
          .selectFrom("k12_subject")
          .select("group_name")
          .where("programme_id", "=", b.programme!)
          .where(sql<boolean>`lower(trim(group_name)) = ${b.group.toLowerCase()}`)
          .executeTakeFirst();
        if (!g) return no("not_found", 404);
        group = g.group_name.trim();
      }
      const dup = await tx
        .selectFrom("k12_position")
        .select("id")
        .where("principal_id", "=", b.principal)
        .where("kind", "=", b.kind)
        .where("ended_at", "is", null)
        .where((eb) =>
          b.programme ? eb("programme_id", "=", b.programme) : eb("programme_id", "is", null),
        )
        .where("moet", "=", !!b.moet)
        .where((eb) =>
          b.subject ? eb("subject_id", "=", b.subject) : eb("subject_id", "is", null),
        )
        .where((eb) =>
          group
            ? eb(sql<string>`lower(subject_group)`, "=", group.toLowerCase())
            : eb("subject_group", "is", null),
        )
        .executeTakeFirst();
      if (dup) return no("already_appointed", 409);
      const id = randomUUID();
      await tx
        .insertInto("k12_position")
        .values({
          org_id: caller.ctx.orgId,
          id,
          principal_id: b.principal,
          kind: b.kind,
          programme_id: b.programme ?? null,
          moet: !!b.moet,
          subject_id: b.subject ?? null,
          subject_group: group,
          appointed_by: caller.ctx.principalId,
          appointed_at: new Date(caller.now()),
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id },
        audit: audit("position", "allowed" as const, { after: b }),
      };
    });
  });

  app.secured("POST", "/v1/school/positions/:id/end", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success)
      return reply.code(404).send({ ok: false, reason: "not_found" });
    await caller.write<unknown>(`POST /v1/school/positions/${id}/end`, {}, async (tx) => {
      const p = await tx
        .selectFrom("k12_position")
        .select(["kind", "principal_id", "programme_id"])
        .where("id", "=", id)
        .where("ended_at", "is", null)
        .executeTakeFirst();
      if (!p)
        return {
          status: 404,
          body: { ok: false, reason: "not_found" },
          audit: audit("position-end", "denied" as const, { reason: "not_found" }),
        };
      const sc = await academicScope(tx, caller);
      const allowed =
        p.kind === "subject_lead"
          ? !!p.programme_id && sc.programmes.has(p.programme_id)
          : p.kind !== "coordinator"
            ? orgAdmin(caller)
            : sc.manager;
      if (!allowed)
        return {
          status: 403,
          body: { ok: false, reason: "not_allowed" },
          audit: audit("position-end", "denied" as const, { reason: "not_allowed" }),
        };
      await tx
        .updateTable("k12_position")
        .set({ ended_by: caller.ctx.principalId, ended_at: new Date(caller.now()) })
        .where("id", "=", id)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("position-end", "allowed" as const, {
          after: { id, kind: p.kind, principal: p.principal_id },
        }),
      };
    });
  });
}
