/*
 * K12-4c (owner 29/12): awards of a K-12 school.
 *  - Titles at the end of a term or the year: the academic manager / administrators define each
 *    title and its rule (term-grade average and lowest, conduct). OGC suggests who meets it; the
 *    school side of the contact book (the learner's teachers, homeroom teacher, coordinators,
 *    administrators) nominates; the programme's coordinator, the academic manager or an
 *    administrator approves or rejects — never the nominator. Families see approved titles.
 *  - Achievements (awards, certificates won): the school side records them, shared with the
 *    family on choice.
 *  - House points: the academic manager / administrators set the houses and who is in each; the
 *    school side gives a learner 1–20 points with a reason. The board compares houses only.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  ACHIEVEMENT_LEVELS,
  CONDUCT_RATINGS,
  type Achievement,
  type AwardRow,
  type AwardSuggestion,
  type AwardsOverview,
  type AwardType,
  type ConductRating,
  type House,
  type LearnerAwardsView,
} from "@ogc/contracts";
import type { AuditEntry } from "../audit.js";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, type AcademicScope } from "./academicScope.js";
import { sideFor, whoAmI } from "./contactBook.js";

const VN = 7 * 3600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const dateOnly = (d: Date | string) =>
  typeof d === "string"
    ? d.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const num = (v: string | number | null) => (v === null || v === undefined ? null : Number(v));
/** higher is better: tot 3 … chua_dat 0 */
const conductRank = (r: string | null) =>
  r === null ? -1 : CONDUCT_RATINGS.length - 1 - CONDUCT_RATINGS.indexOf(r as ConductRating);

async function types(tx: TenantTx): Promise<AwardType[]> {
  return (
    await tx
      .selectFrom("k12_award_type as t")
      .leftJoin("k12_programme as g", "g.id", "t.programme_id")
      .select([
        "t.id",
        "t.programme_id",
        "g.name as programme",
        "t.name",
        "t.scope",
        "t.min_average",
        "t.min_each",
        "t.min_conduct",
        "t.description",
        "t.active",
      ])
      .orderBy("t.name")
      .execute()
  ).map((t) => ({
    id: t.id,
    programmeId: t.programme_id,
    programme: t.programme ?? null,
    name: t.name,
    scope: t.scope,
    minAverage: num(t.min_average),
    minEach: num(t.min_each),
    minConduct: (t.min_conduct as ConductRating | null) ?? null,
    description: t.description,
    active: t.active,
  }));
}

async function awardRows(
  tx: TenantTx,
  me: string,
  sc: AcademicScope | null,
  where: { learner?: string; open?: boolean; approvedOnly?: boolean },
): Promise<AwardRow[]> {
  const rows = (
    await sql<{
      id: string;
      type_id: string;
      type_name: string;
      learner_id: string;
      learner_name: string;
      year: string;
      term: string | null;
      programme_id: string;
      state: AwardRow["state"];
      note: string | null;
      nominated_by: string;
      nominator: string | null;
    }>`
      select a.id, a.type_id, t.name as type_name, a.learner_id, l.display_name as learner_name,
             y.label as year, tm.label as term, y.programme_id, a.state, a.note, a.nominated_by,
             coalesce((select display_name from staff_member where principal_id = a.nominated_by),
                      (select name from teacher where principal_id = a.nominated_by)) as nominator
        from k12_award a
        join k12_award_type t on t.id = a.type_id
        join learner l on l.id = a.learner_id
        join k12_year y on y.id = a.year_id
        left join k12_term tm on tm.id = a.term_id
       where (${where.learner ?? null}::text is null or a.learner_id = ${where.learner ?? null})
         and (not ${!!where.approvedOnly} or a.state = 'approved')
         and (not ${!!where.open} or a.state = 'nominated' or a.decided_at > now() - interval '60 days')
       order by case when a.state = 'nominated' then 0 else 1 end, a.nominated_at desc
       limit 300`.execute(tx)
  ).rows;
  return rows.map((r) => ({
    id: r.id,
    typeId: r.type_id,
    typeName: r.type_name,
    learnerId: r.learner_id,
    learnerName: r.learner_name,
    period: r.term ? `${r.term} · ${r.year}` : r.year,
    state: r.state,
    note: r.note,
    nominatedBy: r.nominator ?? "",
    mine: r.nominated_by === me,
    canDecide:
      !!sc &&
      r.state === "nominated" &&
      r.nominated_by !== me &&
      (sc.all || sc.manager || sc.programmes.has(r.programme_id)),
  }));
}

async function houses(tx: TenantTx): Promise<House[]> {
  return (
    await sql<{
      id: string;
      name: string;
      color: string;
      active: boolean;
      points: number;
      members: number;
    }>`
      select h.id, h.name, h.color, h.active,
             coalesce((select sum(p.points)::int from k12_house_point p where p.house_id = h.id
                        and p.created_at >= coalesce((select min(starts_on) from k12_year where is_current), '1970-01-01')), 0) as points,
             (select count(*)::int from k12_house_member m where m.house_id = h.id) as members
        from k12_house h order by h.name`.execute(tx)
  ).rows;
}

export function registerAwards(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const gate = async (c: Caller) =>
    ["teacher", "staff", "guardian"].includes(c.ctx.role) && (await isK12(c));
  const school = async (c: Caller) => ["teacher", "staff"].includes(c.ctx.role) && (await isK12(c));
  type Out = { status: number; body: unknown; audit: AuditEntry };
  const deny = (
    audit: (o: "denied", e?: object) => AuditEntry,
    reason: string,
    status = 422,
  ): Out => ({
    status,
    body: { ok: false, reason },
    audit: audit("denied", { reason }),
  });

  // ── overview ───────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/awards", async (caller, _req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<AwardsOverview> => {
      const sc = await academicScope(tx, caller);
      const progs = (
        await sql<{ id: string; name: string; year_id: string }>`
          select g.id, g.name, y.id as year_id from k12_programme g
            join k12_year y on y.programme_id = g.id and y.is_current order by g.sort, g.name`.execute(
          tx,
        )
      ).rows;
      const terms = (
        await sql<{ id: string; label: string; year_id: string }>`
          select t.id, t.label, t.year_id from k12_term t join k12_year y on y.id = t.year_id and y.is_current
           order by t.starts_on, t.ends_on desc`.execute(tx)
      ).rows;
      return {
        types: await types(tx),
        canManage: sc.all || sc.manager,
        awards: await awardRows(tx, caller.ctx.principalId, sc, { open: true }),
        houses: await houses(tx),
        programmes: progs.map((p) => ({
          id: p.id,
          name: p.name,
          yearId: p.year_id,
          terms: terms
            .filter((t) => t.year_id === p.year_id)
            .map((t) => ({ id: t.id, label: t.label })),
        })),
      };
    });
    return out;
  });

  // ── titles: define, suggest, nominate, decide ──────────────────────────────────────────────
  const TypeBody = z
    .object({
      id: z.string().uuid().optional(),
      programmeId: z.string().uuid().nullable(),
      name: z.string().trim().min(1).max(120),
      scope: z.enum(["term", "year"]),
      minAverage: z.number().min(0).max(100).nullable(),
      minEach: z.number().min(0).max(100).nullable(),
      minConduct: z.enum(CONDUCT_RATINGS).nullable(),
      description: z.string().trim().max(1000),
      active: z.boolean(),
    })
    .strict();
  app.secured("POST", "/v1/awards/types", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = TypeBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/awards/types", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "award-type", name: b.name },
        outcome,
        ...extra,
      });
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.manager) return deny(audit, "not_allowed", 403);
      const v = {
        programme_id: b.programmeId,
        name: b.name,
        scope: b.scope,
        min_average: b.minAverage,
        min_each: b.minEach,
        min_conduct: b.minConduct,
        description: b.description,
        active: b.active,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      const id = b.id ?? randomUUID();
      if (b.id) {
        const r = await tx
          .updateTable("k12_award_type")
          .set(v)
          .where("id", "=", b.id)
          .executeTakeFirst();
        if (!Number(r.numUpdatedRows)) return deny(audit, "not_found", 404);
      } else
        await tx
          .insertInto("k12_award_type")
          .values({ org_id: caller.ctx.orgId, id, ...v })
          .execute();
      return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: b }) };
    });
  });

  app.secured("GET", "/v1/awards/suggest", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as { type?: string; programme?: string; term?: string };
    const out = await caller.tenant(async (tx): Promise<AwardSuggestion[] | null> => {
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.manager && !sc.programmes.size) return null;
      const t = (await types(tx)).find((x) => x.id === q.type);
      if (!t) return null;
      const prog = t.programmeId ?? q.programme;
      if (!prog || !(sc.all || sc.manager || sc.programmes.has(prog))) return null;
      const year = (
        await sql<{
          id: string;
        }>`select id from k12_year where programme_id = ${prog} and is_current`.execute(tx)
      ).rows[0];
      if (!year) return [];
      const term = t.scope === "term" ? (q.term ?? null) : null;
      if (t.scope === "term" && !term) return null;
      const grades = (
        await sql<{ learner_id: string; grade: string | null }>`
          select g.learner_id, g.grade from k12_term_grade g
            join k12_term tm on tm.id = g.term_id
           where tm.year_id = ${year.id} and g.state = 'final' and g.grade is not null
             and (${term}::uuid is null or g.term_id = ${term}::uuid)`.execute(tx)
      ).rows;
      const conduct = new Map(
        (
          await sql<{ learner_id: string; rating: string }>`
            select learner_id, rating from k12_conduct where year_id = ${year.id}
               and term_id is not distinct from ${term}::uuid`.execute(tx)
        ).rows.map((r) => [r.learner_id, r.rating]),
      );
      const taken = new Set(
        (
          await sql<{ learner_id: string }>`
            select learner_id from k12_award where type_id = ${t.id} and year_id = ${year.id}
               and term_id is not distinct from ${term}::uuid and state <> 'rejected'`.execute(tx)
        ).rows.map((r) => r.learner_id),
      );
      const learners = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from k12_enrolment e join learner l on l.id = e.learner_id
           where e.year_id = ${year.id} order by l.display_name`.execute(tx)
      ).rows;
      const out: AwardSuggestion[] = [];
      for (const l of learners) {
        if (taken.has(l.id)) continue;
        const gs = grades
          .filter((g) => g.learner_id === l.id)
          .map((g) => Number.parseFloat(g.grade!))
          .filter((x) => Number.isFinite(x));
        const average = gs.length
          ? Math.round((gs.reduce((a, b) => a + b, 0) / gs.length) * 100) / 100
          : null;
        const lowest = gs.length ? Math.min(...gs) : null;
        const c = (conduct.get(l.id) as ConductRating | undefined) ?? null;
        if (t.minAverage !== null && (average === null || average < t.minAverage)) continue;
        if (t.minEach !== null && (lowest === null || lowest < t.minEach)) continue;
        if (t.minConduct !== null && conductRank(c) < conductRank(t.minConduct)) continue;
        if (t.minAverage === null && t.minEach === null && t.minConduct === null) continue;
        out.push({ learnerId: l.id, name: l.name, average, lowest, conduct: c });
      }
      return out.slice(0, 500);
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const NominateBody = z
    .object({
      typeId: z.string().uuid(),
      yearId: z.string().uuid(),
      termId: z.string().uuid().nullable(),
      learnerIds: z.array(z.string().min(1).max(64)).min(1).max(500),
      note: z.string().trim().max(1000).optional(),
    })
    .strict();
  app.secured("POST", "/v1/awards/nominate", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = NominateBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/awards/nominate", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "award-nominate", type: b.typeId },
        outcome,
        ...extra,
      });
      const me = await whoAmI(tx, caller);
      if (!me) return deny(audit, "not_allowed", 403);
      const t = (await types(tx)).find((x) => x.id === b.typeId && x.active);
      if (!t) return deny(audit, "not_found", 404);
      const y = (
        await sql<{
          programme_id: string;
        }>`select programme_id from k12_year where id = ${b.yearId} and is_current`.execute(tx)
      ).rows[0];
      if (!y || (t.programmeId && t.programmeId !== y.programme_id))
        return deny(audit, "not_found", 404);
      if ((t.scope === "term") !== !!b.termId) return deny(audit, "scope_mismatch");
      if (b.termId) {
        const tm = await tx
          .selectFrom("k12_term")
          .select("id")
          .where("id", "=", b.termId)
          .where("year_id", "=", b.yearId)
          .executeTakeFirst();
        if (!tm) return deny(audit, "not_found", 404);
      }
      const enrolled = new Set(
        (
          await tx
            .selectFrom("k12_enrolment")
            .select("learner_id")
            .where("year_id", "=", b.yearId)
            .where("learner_id", "in", b.learnerIds)
            .execute()
        ).map((e) => e.learner_id),
      );
      let nominated = 0;
      const held: { learnerId: string; reason: string }[] = [];
      const now = new Date(caller.now());
      for (const l of [...new Set(b.learnerIds)]) {
        if (!enrolled.has(l) || (await sideFor(tx, caller, me, l)) !== "school") {
          held.push({ learnerId: l, reason: "not_yours" });
          continue;
        }
        const r = await sql`
          insert into k12_award (org_id, id, type_id, learner_id, year_id, term_id, state, note, nominated_by, nominated_at)
          values (${caller.ctx.orgId}, ${randomUUID()}, ${t.id}, ${l}, ${b.yearId}, ${b.termId}, 'nominated',
                  ${b.note || null}, ${me.pid}, ${now})
          on conflict do nothing`.execute(tx);
        if (Number(r.numAffectedRows ?? 0)) nominated++;
        else held.push({ learnerId: l, reason: "already" });
      }
      return {
        status: 200,
        body: { ok: true, nominated, held },
        audit: audit("allowed", { after: { nominated, held: held.length } }),
      };
    });
  });

  const DecideBody = z.object({ action: z.enum(["approve", "reject"]) }).strict();
  app.secured("POST", "/v1/awards/:id", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const id = String((req.params as { id: string }).id);
    const B = DecideBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/awards/${id}`, B.data, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "award-decide", award: id, do: B.data.action },
        outcome,
        ...extra,
      });
      const sc = await academicScope(tx, caller);
      const row = (await awardRows(tx, caller.ctx.principalId, sc, {})).find((r) => r.id === id);
      if (!row) return deny(audit, "not_found", 404);
      if (row.state !== "nominated") return deny(audit, "closed");
      if (row.mine) return deny(audit, "own_nomination", 403);
      if (!row.canDecide) return deny(audit, "not_allowed", 403);
      await tx
        .updateTable("k12_award")
        .set({
          state: B.data.action === "approve" ? "approved" : "rejected",
          decided_by: caller.ctx.principalId,
          decided_at: new Date(caller.now()),
        })
        .where("id", "=", id)
        .execute();
      return { status: 200, body: { ok: true }, audit: audit("allowed") };
    });
  });

  // ── a learner's awards, achievements, house and points ─────────────────────────────────────
  app.secured("GET", "/v1/awards/learners/:learnerId", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const out = await caller.tenant(async (tx): Promise<LearnerAwardsView | null> => {
      const me = await whoAmI(tx, caller);
      const side = me && (await sideFor(tx, caller, me, learnerId));
      if (!me || !side) return null;
      const family = side === "family";
      const l = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "=", learnerId)
        .executeTakeFirstOrThrow();
      const sc = family ? null : await academicScope(tx, caller);
      let aq = tx
        .selectFrom("k12_achievement")
        .selectAll()
        .where("learner_id", "=", learnerId)
        .where("hidden_at", "is", null);
      if (family) aq = aq.where("shared", "=", true);
      const ach = await aq.orderBy("on_date", "desc").execute();
      const house = (
        await sql<{ id: string; name: string; color: string }>`
          select h.id, h.name, h.color from k12_house_member m join k12_house h on h.id = m.house_id
           where m.learner_id = ${learnerId}`.execute(tx)
      ).rows[0];
      const pts = (
        await sql<{ points: number; reason: string; created_at: Date; author_name: string }>`
          select points, reason, created_at, author_name from k12_house_point
           where learner_id = ${learnerId}
             and created_at >= coalesce((select min(starts_on) from k12_year where is_current), '1970-01-01')
           order by created_at desc`.execute(tx)
      ).rows;
      return {
        learner: { id: l.id, name: l.display_name },
        family,
        canWrite: !family,
        awards: await awardRows(tx, me.pid, sc, { learner: learnerId, approvedOnly: family }),
        achievements: ach.map((a): Achievement => ({
          id: a.id,
          learnerId: a.learner_id,
          title: a.title,
          level: a.level as Achievement["level"],
          onDate: dateOnly(a.on_date),
          issuer: a.issuer,
          body: a.body,
          shared: a.shared,
          authorName: a.author_name,
          mine: a.author_pid === me.pid,
        })),
        house: house ?? null,
        points: {
          total: pts.reduce((s, p) => s + p.points, 0),
          recent: pts.slice(0, 20).map((p) => ({
            points: p.points,
            reason: p.reason,
            at: new Date(p.created_at).toISOString(),
            by: p.author_name,
          })),
        },
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const AchBody = z
    .object({
      title: z.string().trim().min(1).max(200),
      level: z.enum(ACHIEVEMENT_LEVELS),
      onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      issuer: z.string().trim().max(200).optional(),
      body: z.string().trim().max(2000).optional(),
      shared: z.boolean(),
    })
    .strict();
  app.secured("POST", "/v1/awards/learners/:learnerId/achievements", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const B = AchBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(
      `POST /v1/awards/learners/${learnerId}/achievements`,
      b,
      async (tx) => {
        const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
          action: "students:view",
          resource: { step: "achievement", learner: learnerId },
          outcome,
          ...extra,
        });
        const me = await whoAmI(tx, caller);
        if (!me || (await sideFor(tx, caller, me, learnerId)) !== "school")
          return deny(audit, "not_found", 404);
        if (b.onDate > vnDay(caller.now())) return deny(audit, "future_date");
        const id = randomUUID();
        await tx
          .insertInto("k12_achievement")
          .values({
            org_id: caller.ctx.orgId,
            id,
            learner_id: learnerId,
            title: b.title,
            level: b.level,
            on_date: b.onDate,
            issuer: b.issuer || null,
            body: b.body || null,
            shared: b.shared,
            author_pid: me.pid,
            author_name: me.name.slice(0, 120),
            created_at: new Date(caller.now()),
            hidden_at: null,
          })
          .execute();
        return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: { id } }) };
      },
    );
  });
  const AchAct = z.object({ action: z.enum(["share", "unshare", "hide"]) }).strict();
  app.secured("POST", "/v1/awards/achievements/:id", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const id = String((req.params as { id: string }).id);
    const B = AchAct.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/awards/achievements/${id}`, B.data, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "achievement", achievement: id, do: B.data.action },
        outcome,
        ...extra,
      });
      const a = await tx
        .selectFrom("k12_achievement")
        .select(["author_pid", "hidden_at"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!a || a.hidden_at) return deny(audit, "not_found", 404);
      const sc = await academicScope(tx, caller);
      if (a.author_pid !== caller.ctx.principalId && !sc.all && !sc.manager)
        return deny(audit, "not_allowed", 403);
      await tx
        .updateTable("k12_achievement")
        .set(
          B.data.action === "hide"
            ? { hidden_at: new Date(caller.now()) }
            : { shared: B.data.action === "share" },
        )
        .where("id", "=", id)
        .execute();
      return { status: 200, body: { ok: true }, audit: audit("allowed") };
    });
  });

  // ── houses ──────────────────────────────────────────────────────────────────────────────────
  const HouseBody = z
    .object({
      id: z.string().uuid().optional(),
      name: z.string().trim().min(1).max(60),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      active: z.boolean(),
    })
    .strict();
  app.secured("POST", "/v1/awards/houses", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = HouseBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/awards/houses", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "house", name: b.name },
        outcome,
        ...extra,
      });
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.manager) return deny(audit, "not_allowed", 403);
      const same = await tx
        .selectFrom("k12_house")
        .select("id")
        .where("name", "=", b.name)
        .executeTakeFirst();
      if (same && same.id !== b.id) return deny(audit, "name_taken");
      const id = b.id ?? randomUUID();
      if (b.id) {
        const r = await tx
          .updateTable("k12_house")
          .set({ name: b.name, color: b.color, active: b.active })
          .where("id", "=", b.id)
          .executeTakeFirst();
        if (!Number(r.numUpdatedRows)) return deny(audit, "not_found", 404);
      } else
        await tx
          .insertInto("k12_house")
          .values({ org_id: caller.ctx.orgId, id, name: b.name, color: b.color, active: b.active })
          .execute();
      return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: b }) };
    });
  });
  const MembersBody = z
    .object({
      houseId: z.string().uuid().nullable(),
      learnerIds: z.array(z.string().min(1).max(64)).min(1).max(2000),
    })
    .strict();
  app.secured("POST", "/v1/awards/houses/members", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = MembersBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/awards/houses/members", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "house-members", house: b.houseId },
        outcome,
        ...extra,
      });
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.manager) return deny(audit, "not_allowed", 403);
      if (b.houseId) {
        const h = await tx
          .selectFrom("k12_house")
          .select("id")
          .where("id", "=", b.houseId)
          .executeTakeFirst();
        if (!h) return deny(audit, "not_found", 404);
      }
      const ids = [...new Set(b.learnerIds)];
      const known = (
        await tx.selectFrom("learner").select("id").where("id", "in", ids).execute()
      ).map((l) => l.id);
      await tx
        .deleteFrom("k12_house_member")
        .where("learner_id", "in", known.length ? known : ["-"])
        .execute();
      if (b.houseId && known.length)
        await tx
          .insertInto("k12_house_member")
          .values(
            known.map((l) => ({ org_id: caller.ctx.orgId, learner_id: l, house_id: b.houseId! })),
          )
          .execute();
      return {
        status: 200,
        body: { ok: true, saved: known.length },
        audit: audit("allowed", { after: { saved: known.length } }),
      };
    });
  });
  const PointsBody = z
    .object({ points: z.number().int().min(1).max(20), reason: z.string().trim().min(1).max(200) })
    .strict();
  app.secured("POST", "/v1/awards/learners/:learnerId/points", async (caller, req, reply) => {
    if (!(await school(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const B = PointsBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/awards/learners/${learnerId}/points`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "house-points", learner: learnerId },
        outcome,
        ...extra,
      });
      const me = await whoAmI(tx, caller);
      if (!me || (await sideFor(tx, caller, me, learnerId)) !== "school")
        return deny(audit, "not_found", 404);
      const m = (
        await sql<{ house_id: string; active: boolean }>`
          select m.house_id, h.active from k12_house_member m join k12_house h on h.id = m.house_id
           where m.learner_id = ${learnerId}`.execute(tx)
      ).rows[0];
      if (!m || !m.active) return deny(audit, "no_house");
      await tx
        .insertInto("k12_house_point")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          learner_id: learnerId,
          house_id: m.house_id,
          points: b.points,
          reason: b.reason,
          author_pid: me.pid,
          author_name: me.name.slice(0, 120),
          created_at: new Date(caller.now()),
        })
        .execute();
      return { status: 200, body: { ok: true }, audit: audit("allowed", { after: b }) };
    });
  });
}
