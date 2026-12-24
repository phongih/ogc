/*
 * K12-MB-1 (owner 24/12, OGC-ADR-090): the school's ManageBac, read-only — step 1, the structure.
 *  - The org admin stores a READ-ONLY token (a token with any write permission is refused), sealed
 *    with OGC_SECRETS_KEY; it never comes back out of the API.
 *  - Staff with school:manage preview, then import, the current and coming years of the programmes
 *    OGC knows (IB PYP / MYP / DP; MOET ps / ms / hs → GDPT 2018): years and terms, holidays,
 *    subjects. Programmes are matched to the school's OGC programmes by preset (never created
 *    here); years by ManageBac id, else by overlapping dates; terms by id, dates or name; subjects by
 *    id, else by name. Nothing in OGC is deleted or renamed. k12_ext remembers the ManageBac ids.
 *  - No person is read: teachers and classes are MB-2, students and parents MB-3.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  type EduPackage,
  type ManagebacView,
  type PlanHow,
  type StructurePlan,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { open, seal } from "../secretBox.js";
import {
  fetchStructure,
  MB_HOSTS,
  MB_PRESET,
  MbError,
  mbClient,
  tokenCheck,
  type MbHost,
  type MbStructure,
} from "../managebac.js";

const AAD = (org: string) => `managebac:${org}`;
const VN = 7 * 3_600_000;
const vnToday = (now: number) => new Date(now + VN).toISOString().slice(0, 10);
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const cut = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

export interface OgcState {
  programmes: { id: string; preset: string; name: string }[];
  years: {
    id: string;
    programme_id: string;
    label: string;
    starts_on: string;
    ends_on: string;
    is_current: boolean;
  }[];
  terms: { id: string; year_id: string; label: string; starts_on: string; ends_on: string }[];
  holidays: { year_id: string; starts_on: string; ends_on: string }[];
  subjects: { id: string; programme_id: string; name: string }[];
  ext: { kind: string; ext_id: string; ogc_id: string }[];
}

/** What importing would do — and, with ids, how (pure: tested without a database). */
export function planStructure(mb: MbStructure, s: OgcState, today: string) {
  const ext = (kind: string, id: string) =>
    s.ext.find((e) => e.kind === kind && e.ext_id === id)?.ogc_id ?? null;
  const ops: {
    years: {
      extId: string;
      id: string;
      programmeId: string;
      label: string;
      startsOn: string;
      endsOn: string;
      current: boolean;
    }[];
    terms: {
      extId: string;
      id: string;
      yearId: string;
      label: string;
      startsOn: string;
      endsOn: string;
    }[];
    holidays: { yearId: string; from: string; to: string }[];
    subjects: { extId: string; id: string; programmeId: string; name: string; group: string }[];
    links: { kind: "programme" | "year" | "term" | "subject"; extId: string; ogcId: string }[];
  } = { years: [], terms: [], holidays: [], subjects: [], links: [] };

  // programmes: matched by preset, never created
  const progOf = new Map<string, { id: string; name: string } | null>();
  const programmes: StructurePlan["programmes"] = [];
  for (const code of [...new Set(mb.years.map((y) => y.code))]) {
    const preset = MB_PRESET[code]!;
    const linked = ext("programme", code);
    const p =
      s.programmes.find((x) => x.id === linked) ??
      s.programmes.find((x) => x.preset === preset) ??
      null;
    progOf.set(code, p);
    if (p && !linked) ops.links.push({ kind: "programme", extId: code, ogcId: p.id });
    programmes.push({
      code,
      name: mb.programmes.find((x) => x.code === code)?.name ?? code,
      preset,
      ogc: p?.name ?? null,
      how: !p ? "missing" : linked ? "linked" : "matched",
    });
  }

  const years: StructurePlan["years"] = [];
  const createdCurrent = new Set<string>();
  for (const y of mb.years) {
    const p = progOf.get(y.code);
    const entry: StructurePlan["years"][number] = {
      code: y.code,
      name: y.name,
      startsOn: y.startsOn,
      endsOn: y.endsOn,
      ogc: null,
      how: "missing",
      terms: [],
      holidays: [],
    };
    years.push(entry);
    if (!p) continue;
    const linked = ext("year", y.id);
    const mine = s.years.filter((x) => x.programme_id === p.id);
    let oy =
      mine.find((x) => x.id === linked) ??
      mine.find((x) => x.starts_on <= y.endsOn && y.startsOn <= x.ends_on) ??
      null;
    let label = cut(y.name, 40);
    if (oy) {
      entry.how = linked ? "linked" : "matched";
      entry.ogc = oy.label;
      if (!linked) ops.links.push({ kind: "year", extId: y.id, ogcId: oy.id });
    } else {
      if (mine.some((x) => x.label.toLowerCase() === label.toLowerCase()))
        label = cut(`${label} (MB)`, 40);
      const current =
        y.startsOn <= today &&
        today <= y.endsOn &&
        !mine.some((x) => x.is_current) &&
        !createdCurrent.has(p.id);
      if (current) createdCurrent.add(p.id);
      oy = {
        id: randomUUID(),
        programme_id: p.id,
        label,
        starts_on: y.startsOn,
        ends_on: y.endsOn,
        is_current: current,
      };
      ops.years.push({
        extId: y.id,
        id: oy.id,
        programmeId: p.id,
        label,
        startsOn: y.startsOn,
        endsOn: y.endsOn,
        current,
      });
      ops.links.push({ kind: "year", extId: y.id, ogcId: oy.id });
      entry.how = "create";
      entry.ogc = label;
    }
    // terms inside the OGC year
    const terms = s.terms.filter((t) => t.year_id === oy!.id);
    const labels = new Set(terms.map((t) => t.label.toLowerCase()));
    for (const t of y.terms) {
      const tl = ext("term", t.id);
      const ot =
        terms.find((x) => x.id === tl) ??
        terms.find((x) => x.starts_on === t.startsOn && x.ends_on === t.endsOn) ??
        terms.find((x) => norm(x.label) === norm(t.name));
      let how: PlanHow;
      if (ot) {
        how = tl ? "linked" : "matched";
        if (!tl) ops.links.push({ kind: "term", extId: t.id, ogcId: ot.id });
      } else if (t.startsOn < oy.starts_on || t.endsOn > oy.ends_on || !(t.endsOn > t.startsOn)) {
        how = "outside";
      } else {
        let l = cut(t.name, 40) || "Term";
        if (labels.has(l.toLowerCase())) l = cut(`${l} ${t.startsOn}`, 40);
        labels.add(l.toLowerCase());
        const id = randomUUID();
        ops.terms.push({
          extId: t.id,
          id,
          yearId: oy.id,
          label: l,
          startsOn: t.startsOn,
          endsOn: t.endsOn,
        });
        ops.links.push({ kind: "term", extId: t.id, ogcId: id });
        how = "create";
      }
      entry.terms.push({ name: t.name, startsOn: t.startsOn, endsOn: t.endsOn, how });
    }
    // holidays: added once (same dates)
    const have = s.holidays.filter((h) => h.year_id === oy!.id);
    for (const h of y.holidays) {
      const exists = have.some((x) => x.starts_on === h.from && x.ends_on === h.to);
      if (!exists) ops.holidays.push({ yearId: oy.id, from: h.from, to: h.to });
      entry.holidays.push({ ...h, how: exists ? "exists" : "create" });
    }
  }

  // subjects by programme
  const subjects: StructurePlan["subjects"] = [];
  const taken = new Map<string, Set<string>>();
  // the same name in two groups of a programme (English in Language and Literature AND in Language
  // Acquisition) stays two subjects: "English (Language Acquisition)"
  const groupsOf = new Map<string, Set<string>>();
  for (const x of mb.subjects) {
    const k = `${x.code}|${norm(x.name)}`;
    groupsOf.set(k, (groupsOf.get(k) ?? new Set()).add(norm(x.group)));
  }
  for (const x of mb.subjects) {
    const p = progOf.get(x.code);
    const twice = (groupsOf.get(`${x.code}|${norm(x.name)}`)?.size ?? 0) > 1 && x.group.trim();
    const name = cut(twice ? `${x.name} (${x.group})` : x.name, 80);
    if (name.length < 2) continue;
    if (!p) {
      subjects.push({ code: x.code, name, group: x.group, how: "missing" });
      continue;
    }
    const linked = ext("subject", x.id);
    const os =
      s.subjects.find((o) => o.id === linked) ??
      s.subjects.find((o) => o.programme_id === p.id && norm(o.name) === norm(name));
    if (!taken.has(p.id))
      taken.set(
        p.id,
        new Set(s.subjects.filter((o) => o.programme_id === p.id).map((o) => norm(o.name))),
      );
    let how: PlanHow;
    if (os) {
      how = linked ? "linked" : "matched";
      if (!linked) ops.links.push({ kind: "subject", extId: x.id, ogcId: os.id });
    } else if (taken.get(p.id)!.has(norm(name))) {
      how = "matched"; // the same name twice in ManageBac: one OGC subject
    } else {
      const id = randomUUID();
      taken.get(p.id)!.add(norm(name));
      ops.subjects.push({ extId: x.id, id, programmeId: p.id, name, group: cut(x.group, 40) });
      ops.links.push({ kind: "subject", extId: x.id, ogcId: id });
      how = "create";
    }
    subjects.push({ code: x.code, name, group: x.group, how });
  }

  const plan: Omit<StructurePlan, "at" | "applied"> = {
    school: mb.school,
    programmes,
    years,
    subjects,
    counts: {
      years: ops.years.length,
      terms: ops.terms.length,
      holidays: ops.holidays.length,
      subjects: ops.subjects.length,
      linked: ops.links.length,
    },
  };
  return { plan, ops };
}

async function stateOf(tx: TenantTx): Promise<OgcState> {
  const [programmes, years, terms, holidays, subjects, ext] = await Promise.all([
    tx
      .selectFrom("k12_programme")
      .select(["id", "preset", "name"])
      .orderBy("sort")
      .orderBy("name")
      .execute(),
    sql<OgcState["years"][number]>`
      select id, programme_id, label, starts_on::text, ends_on::text, is_current from k12_year`
      .execute(tx)
      .then((r) => r.rows),
    sql<
      OgcState["terms"][number]
    >`select id, year_id, label, starts_on::text, ends_on::text from k12_term`
      .execute(tx)
      .then((r) => r.rows),
    sql<
      OgcState["holidays"][number]
    >`select year_id, starts_on::text, ends_on::text from k12_holiday`
      .execute(tx)
      .then((r) => r.rows),
    tx.selectFrom("k12_subject").select(["id", "programme_id", "name"]).execute(),
    tx
      .selectFrom("k12_ext")
      .select(["kind", "ext_id", "ogc_id"])
      .where("source", "=", "managebac")
      .execute(),
  ]);
  return { programmes, years, terms, holidays, subjects, ext };
}

export function registerSchoolManagebac(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
  secretsKey: Buffer | undefined,
  fetchFn: typeof fetch = fetch,
  pauseMs = 250,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const canImport = (c: Caller) =>
    c.ctx.role === "staff" && authorize(c.ctx, "school:manage", { orgId: c.ctx.orgId }).allow;
  const canConnect = (c: Caller) => c.ctx.role === "staff" && c.ctx.orgAdmin === true;

  app.secured("GET", "/v1/school/managebac", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    return caller.tenant(async (tx): Promise<ManagebacView> => {
      const c = await tx
        .selectFrom("k12_mb_connection")
        .select(["host", "school_name", "grants", "set_at", "last_import"])
        .executeTakeFirst();
      return {
        connected: !!c,
        host: c?.host ?? null,
        school: c?.school_name ?? null,
        grants: c?.grants ?? 0,
        setAt: c ? new Date(c.set_at).toISOString() : null,
        lastImport: (c?.last_import as StructurePlan | null) ?? null,
        canConnect: canConnect(caller),
        canImport: canImport(caller),
        secretsReady: !!secretsKey,
      };
    });
  });

  // the org admin stores (or clears) a read-only token, tested first
  app.secured("PUT", "/v1/school/managebac", async (caller, req, reply) => {
    if (!canConnect(caller)) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({ host: z.enum(MB_HOSTS), token: z.string().max(400) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const { host, token } = B.data;
    if (token && !secretsKey)
      return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    let check: Awaited<ReturnType<typeof tokenCheck>> | null = null;
    if (token) {
      if (token.length < 16) return reply.code(400).send({ ok: false, reason: "token_too_short" });
      try {
        check = await tokenCheck(mbClient(host, token, fetchFn, pauseMs));
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        return reply
          .code(422)
          .send({
            ok: false,
            reason: st === 401 || st === 403 ? "token_refused" : "managebac_unreachable",
          });
      }
      if (check.writes > 0)
        return reply.code(422).send({ ok: false, reason: "token_can_write", writes: check.writes });
    }
    await caller.write<unknown>(
      "PUT /v1/school/managebac",
      { host, token: token ? "set" : "cleared" },
      async (tx) => {
        if (!token) await tx.deleteFrom("k12_mb_connection").execute();
        else {
          const row = {
            host,
            token_box: seal(secretsKey!, token, AAD(caller.ctx.orgId)),
            school_name: check!.school?.slice(0, 120) ?? null,
            grants: check!.grants,
            set_by: caller.ctx.principalId,
            set_at: new Date(caller.now()),
          };
          await tx
            .insertInto("k12_mb_connection")
            .values({ org_id: caller.ctx.orgId, ...row })
            .onConflict((oc) => oc.column("org_id").doUpdateSet(row))
            .execute();
        }
        return {
          status: 200,
          body: { ok: true, school: check?.school ?? null, grants: check?.grants ?? 0 },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-connect" },
            outcome: "allowed" as const,
            after: { host, token: token ? "set" : "cleared", grants: check?.grants ?? 0 },
          },
        };
      },
    );
  });

  // preview (apply: false) or import (apply: true) the structure
  app.secured("POST", "/v1/school/managebac/structure", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff")
      return reply.code(403).send({ ok: false, reason: "not_staff" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    if (!canImport(caller)) return reply.code(403).send({ ok: false, reason: "access_policy" });
    const B = z.object({ apply: z.boolean() }).strict().safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    if (!secretsKey) return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    const conn = await caller.tenant((tx) =>
      tx.selectFrom("k12_mb_connection").select(["host", "token_box"]).executeTakeFirst(),
    );
    if (!conn) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const token = open(secretsKey, conn.token_box, AAD(caller.ctx.orgId));
    if (!token) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const today = vnToday(caller.now());
    let mb: MbStructure;
    try {
      mb = await fetchStructure(mbClient(conn.host as MbHost, token, fetchFn, pauseMs), today);
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      return reply
        .code(502)
        .send({
          ok: false,
          reason: st === 401 || st === 403 ? "token_refused" : "managebac_unreachable",
        });
    }
    await caller.write<unknown>("POST /v1/school/managebac/structure", B.data, async (tx) => {
      await sql`select pg_advisory_xact_lock(hashtext('managebac:' || ${caller.ctx.orgId}))`.execute(
        tx,
      );
      const { plan, ops } = planStructure(mb, await stateOf(tx), today);
      const out: StructurePlan = {
        at: new Date(caller.now()).toISOString(),
        applied: B.data.apply,
        ...plan,
      };
      if (B.data.apply) {
        const org = caller.ctx.orgId;
        const now = new Date(caller.now());
        for (const y of ops.years) {
          if (y.current)
            await tx
              .updateTable("k12_year")
              .set({ is_current: false })
              .where("programme_id", "=", y.programmeId)
              .execute();
          await tx
            .insertInto("k12_year")
            .values({
              org_id: org,
              id: y.id,
              programme_id: y.programmeId,
              label: y.label,
              starts_on: y.startsOn,
              ends_on: y.endsOn,
              is_current: y.current,
              created_by: caller.ctx.principalId,
              created_at: now,
            })
            .execute();
        }
        for (const t of ops.terms)
          await tx
            .insertInto("k12_term")
            .values({
              org_id: org,
              id: t.id,
              year_id: t.yearId,
              label: t.label,
              starts_on: t.startsOn,
              ends_on: t.endsOn,
            })
            .execute();
        for (const h of ops.holidays)
          await tx
            .insertInto("k12_holiday")
            .values({
              org_id: org,
              id: randomUUID(),
              year_id: h.yearId,
              label: "ManageBac",
              starts_on: h.from,
              ends_on: h.to,
              added_by: caller.ctx.principalId,
            })
            .execute();
        for (const x of ops.subjects)
          await tx
            .insertInto("k12_subject")
            .values({
              org_id: org,
              id: x.id,
              programme_id: x.programmeId,
              name: x.name,
              group_name: x.group,
              source: "managebac",
            })
            .execute();
        for (const l of ops.links)
          await tx
            .insertInto("k12_ext")
            .values({ org_id: org, kind: l.kind, ext_id: l.extId, ogc_id: l.ogcId })
            .onConflict((oc) =>
              oc.columns(["org_id", "source", "kind", "ext_id"]).doUpdateSet({ ogc_id: l.ogcId }),
            )
            .execute();
        await tx
          .updateTable("k12_mb_connection")
          .set({ last_import: JSON.stringify(out) as never })
          .execute();
      }
      return {
        status: 200,
        body: { ok: true, structure: out },
        audit: {
          action: "school:manage",
          resource: { step: "managebac-structure" },
          outcome: "allowed" as const,
          after: { apply: B.data.apply, ...plan.counts },
        },
      };
    });
  });
}
