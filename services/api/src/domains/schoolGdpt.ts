/*
 * HB-1 (owner 29/12): the GDPT 2018 gradebook of a THCS / THPT subject class (TT 22/2021, amended
 * by TT 89/2026). The rules are in @ogc/contracts (gdpt.ts).
 *
 *  - The semesters are the year's terms that no other term contains (a quarter sits inside its
 *    semester), in order: học kỳ I, học kỳ II.
 *  - Per learner and semester: ĐĐGtx (the subject's count: 2–4), ĐĐGgk, ĐĐGck — scores 0–10
 *    with one decimal, or Đ / CĐ when the subject is assessed by comment — and a comment.
 *    OGC computes ĐTBmhk, and with both semesters ĐTBmcn (or the comment subject's year result).
 *  - Who: the class's teachers, the programme's coordinator, the subject's Subject Lead (as for
 *    term grades). How the subject is assessed, and its ĐĐGtx count: the coordinator or the
 *    Subject Lead.
 *  - draft → final; a final row is reopened on purpose; every write audited.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  gdptDefaultAssess,
  gdptPass,
  gdptScore,
  gdptTermAverage,
  gdptTermPass,
  gdptYearAverage,
  type GdptAssess,
  type GdptClassMarks,
  type GdptMarkRow,
  type GdptSemester,
  type GdptSubjectResult,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, leadsSubject } from "./academicScope.js";
import { ownsClass } from "./attendance.js";
import { mayLinkTasks, taskPlanOf } from "./classTaskLinks.js";

const VN = 7 * 3600_000;
const SECONDARY = ["gdpt_lower", "gdpt_upper"];

export async function gdptClass(tx: TenantTx, classId: string) {
  return (
    await sql<{
      preset: string;
      year_id: string;
      programme_id: string;
      subject_id: string;
      subject: string;
      group_name: string;
      gdpt_assess: GdptAssess | null;
      gdpt_tx: number | null;
    }>`
      select g.preset, k.year_id, y.programme_id, k.subject_id, s.name as subject, s.group_name,
             s.gdpt_assess, s.gdpt_tx
        from k12_class k join k12_year y on y.id = k.year_id
        join k12_programme g on g.id = y.programme_id
        join k12_subject s on s.id = k.subject_id
       where k.class_id = ${classId}`.execute(tx)
  ).rows[0];
}
export const assessOf = (s: { subject: string; gdpt_assess: GdptAssess | null }): GdptAssess =>
  s.gdpt_assess ?? gdptDefaultAssess(s.subject);
export const txCountOf = (s: { gdpt_tx: number | null }) => s.gdpt_tx ?? 2;

/** học kỳ I, học kỳ II: the year's terms no other term contains */
export async function semestersOf(tx: TenantTx, yearId: string): Promise<GdptSemester[]> {
  const terms = (
    await sql<GdptSemester>`
      select id, label, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
        from k12_term where year_id = ${yearId} order by starts_on, ends_on desc`.execute(tx)
  ).rows;
  return terms
    .filter(
      (t) =>
        !terms.some(
          (o) =>
            o.id !== t.id && o.from <= t.from && o.to >= t.to && (o.from < t.from || o.to > t.to),
        ),
    )
    .slice(0, 2);
}

type Mark = { tx: string[]; gk: string | null; ck: string | null };
/** one learner's result in a subject for a semester (null while incomplete) */
export function termResult(assess: GdptAssess, txCount: number, m: Mark | undefined) {
  if (!m || m.tx.length < txCount) return { avg: null, pass: null };
  return assess === "score"
    ? { avg: gdptTermAverage(m.tx, m.gk, m.ck), pass: null }
    : { avg: null, pass: gdptTermPass(m.tx, m.gk, m.ck) };
}
export function yearResult(
  assess: GdptAssess,
  txCount: number,
  hk1: Mark | undefined,
  hk2: Mark | undefined,
): GdptSubjectResult | null {
  const a = termResult(assess, txCount, hk1);
  const b = termResult(assess, txCount, hk2);
  if (assess === "score") {
    const avg = gdptYearAverage(a.avg, b.avg);
    return avg === null ? null : { assess, avg };
  }
  return b.pass === null ? null : { assess, pass: b.pass };
}

export async function marksOf(tx: TenantTx, classId: string, termIds: string[]) {
  if (!termIds.length) return [];
  return (
    await tx
      .selectFrom("k12_gdpt_mark")
      .selectAll()
      .where("class_id", "=", classId)
      .where("term_id", "in", termIds)
      .execute()
  ).map((m) => ({ ...m, tx: (m.tx as string[]) ?? [] }));
}

export function registerSchoolGdpt(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/classes/:id/gdpt-marks", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const want = String((req.query as { term?: string }).term ?? "");
    if (!(await isK12(caller))) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<GdptClassMarks | "denied" | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const meta = await gdptClass(tx, id);
      if (!meta) return null;
      if (!SECONDARY.includes(meta.preset)) return { gdpt: false };
      const plan = await taskPlanOf(tx, id);
      if (!(await mayLinkTasks(tx, caller, id, plan))) return "denied";
      const semesters = await semestersOf(tx, meta.year_id);
      const today = new Date(caller.now() + VN).toISOString().slice(0, 10);
      const semester =
        semesters.find((s) => s.id === want) ??
        semesters.find((s) => s.from <= today && s.to >= today) ??
        semesters.filter((s) => s.from <= today).at(-1) ??
        semesters[0] ??
        null;
      const assess = assessOf(meta);
      const txCount = txCountOf(meta);
      const learners = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from roster r join learner l on l.id = r.learner_id
           where r.class_id = ${id} order by l.display_name`.execute(tx)
      ).rows;
      const marks = await marksOf(
        tx,
        id,
        semesters.map((s) => s.id),
      );
      const of = (term: string | undefined, learner: string) =>
        term ? marks.find((m) => m.term_id === term && m.learner_id === learner) : undefined;
      const rows: GdptMarkRow[] = learners.map((l) => {
        const m = semester ? of(semester.id, l.id) : undefined;
        const r = termResult(assess, txCount, m);
        return {
          learnerId: l.id,
          name: l.name,
          tx: m?.tx ?? [],
          gk: m?.gk ?? null,
          ck: m?.ck ?? null,
          comment: m?.comment ?? null,
          state: m?.state ?? null,
          avg: r.avg,
          pass: r.pass,
          year:
            semesters.length === 2
              ? yearResult(assess, txCount, of(semesters[0]!.id, l.id), of(semesters[1]!.id, l.id))
              : null,
        };
      });
      return {
        gdpt: true,
        classId: id,
        subject: meta.subject,
        assess,
        txCount,
        semesters,
        semester,
        rows,
        canMode: leadsSubject(await academicScope(tx, caller), {
          id: meta.subject_id,
          programme_id: meta.programme_id,
          group_name: meta.group_name,
        }),
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const MarkStr = z.string().trim().max(4);
  const Body = z
    .object({
      term: z.string().uuid(),
      rows: z
        .array(
          z
            .object({
              learnerId: z.string().min(1).max(64),
              tx: z.array(MarkStr).max(6),
              gk: MarkStr.nullable(),
              ck: MarkStr.nullable(),
              comment: z.string().trim().max(2000).nullable().optional(),
            })
            .strict(),
        )
        .max(200)
        .default([]),
      finalise: z.boolean().optional(),
      reopen: z.array(z.string().min(1).max(64)).max(200).optional(),
    })
    .strict();
  app.secured("POST", "/v1/classes/:id/gdpt-marks", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = Body.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/classes/${id}/gdpt-marks`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "class:gdpt-marks",
        resource: { classId: id, term: b.term },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const meta = await gdptClass(tx, id);
      if (!meta || !SECONDARY.includes(meta.preset)) return no("not_found", 404);
      const plan = await taskPlanOf(tx, id);
      if (!(await mayLinkTasks(tx, caller, id, plan))) return no("not_allowed", 403);
      if (!(await semestersOf(tx, meta.year_id)).some((s) => s.id === b.term))
        return no("not_found", 404);
      const assess = assessOf(meta);
      const roster = new Set(
        (
          await tx.selectFrom("roster").select("learner_id").where("class_id", "=", id).execute()
        ).map((r) => r.learner_id),
      );
      const had = new Map(
        (await marksOf(tx, id, [b.term])).map((m) => [m.learner_id, m.state] as const),
      );
      const ok = (m: string | null) =>
        m === null ||
        m === "" ||
        (assess === "score" ? gdptScore(m) !== null : gdptPass(m) !== null);
      const norm = (m: string | null) => {
        if (m === null || m === "") return null;
        if (assess === "comment") return gdptPass(m) ? "Đ" : "CĐ";
        return String(gdptScore(m));
      };
      for (const r of b.rows) {
        if (!roster.has(r.learnerId)) return no("not_in_class");
        if (had.get(r.learnerId) === "final" && !b.reopen?.includes(r.learnerId))
          return no("final", 409);
        if (![...r.tx, r.gk, r.ck].every(ok))
          return no(assess === "score" ? "score_0_10" : "dat_chua_dat");
      }
      const now = new Date(caller.now());
      const me = caller.ctx.principalId;
      for (const l of b.reopen ?? [])
        await tx
          .updateTable("k12_gdpt_mark")
          .set({ state: "draft", set_by: me, set_at: now })
          .where("class_id", "=", id)
          .where("term_id", "=", b.term)
          .where("learner_id", "=", l)
          .execute();
      for (const r of b.rows) {
        const v = {
          tx: JSON.stringify(r.tx.filter((m) => m !== "").map(norm)),
          gk: norm(r.gk),
          ck: norm(r.ck),
          comment: r.comment || null,
          state: b.finalise ? ("final" as const) : ("draft" as const),
          set_by: me,
          set_at: now,
        };
        await tx
          .insertInto("k12_gdpt_mark")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            class_id: id,
            term_id: b.term,
            learner_id: r.learnerId,
            ...v,
          })
          .onConflict((oc) =>
            oc.columns(["org_id", "class_id", "term_id", "learner_id"]).doUpdateSet(v),
          )
          .execute();
      }
      // finalising the whole class: every row already saved goes final too
      if (b.finalise && !b.rows.length)
        await tx
          .updateTable("k12_gdpt_mark")
          .set({ state: "final", set_by: me, set_at: now })
          .where("class_id", "=", id)
          .where("term_id", "=", b.term)
          .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("allowed", {
          after: { rows: b.rows.length, finalise: !!b.finalise, reopen: b.reopen ?? [] },
        }),
      };
    });
  });

  app.secured("POST", "/v1/classes/:id/gdpt-mode", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({ assess: z.enum(["score", "comment"]), txCount: z.number().int().min(2).max(4) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/classes/${id}/gdpt-mode`, B.data, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:gdpt-mode",
        resource: { classId: id },
        outcome,
        ...extra,
      });
      const meta = await gdptClass(tx, id);
      if (!meta || !SECONDARY.includes(meta.preset))
        return { status: 404, body: { ok: false, reason: "not_found" }, audit: audit("denied") };
      const may = leadsSubject(await academicScope(tx, caller), {
        id: meta.subject_id,
        programme_id: meta.programme_id,
        group_name: meta.group_name,
      });
      if (!may)
        return {
          status: 403,
          body: { ok: false, reason: "not_allowed" },
          audit: audit("denied", { reason: "not_allowed" }),
        };
      // marks already given in the other mode would no longer read: refuse the switch
      if (B.data.assess !== assessOf(meta)) {
        const any = await tx
          .selectFrom("k12_gdpt_mark as m")
          .innerJoin("k12_class as k", "k.class_id", "m.class_id")
          .select("m.id")
          .where("k.subject_id", "=", meta.subject_id)
          .where("k.year_id", "=", meta.year_id)
          .limit(1)
          .executeTakeFirst();
        if (any)
          return {
            status: 409,
            body: { ok: false, reason: "has_marks" },
            audit: audit("denied", { reason: "has_marks" }),
          };
      }
      await tx
        .updateTable("k12_subject")
        .set({ gdpt_assess: B.data.assess, gdpt_tx: B.data.txCount })
        .where("id", "=", meta.subject_id)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("allowed", {
          before: { assess: meta.gdpt_assess, txCount: meta.gdpt_tx },
          after: B.data,
        }),
      };
    });
  });
}
