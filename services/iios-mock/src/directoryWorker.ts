/*
 * Directory worker (OGC-ADR-049). Applies queued directory changes — the only process that holds the
 * IIOS kernel's bootstrap password. Runs as root on VM 2 from a systemd timer (once a minute):
 *
 *   node dist/directory-worker.mjs          # env: IIOS_MOCK_DATABASE_URL, DATABASE_URL_MIGRATE,
 *                                            #      OGC_IIOS_SECRETS (default /etc/ogc/iios-kernel.secrets)
 *
 * Each pending request is re-validated against the CURRENT state (the UI may be stale) with the same
 * rules as the pilot directory tool — ≤ 15 learners, one e-mail per principal, labels unique,
 * references exist — then applied: kernel (bootstrap) → OGC (owner role) → IIOS (invite, claims).
 * The SQL is idempotent. A refused request is marked `rejected` with a short reason the UI shows.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { migrate } from "./pgStore.js";
import { pgIdentityStore } from "./identity.js";
// @ts-expect-error — plain .mjs shared with the directory tool (no types)
import * as P from "../../../ops/pilot/provision.mjs";
// @ts-expect-error — plain .mjs helper (no types)
import { uuid5 } from "../../../ops/iios/gen-seed.mjs";

export interface WorkerPools {
  iios: pg.Pool; // the IIOS database (queue, identity links)
  kernel: pg.Pool; // the IIOS kernel `dak` as bootstrap
  ogc: pg.Pool; // the OGC database as the owner role
}

class Refused extends Error {}
const refuse = (reason: string): never => {
  throw new Refused(reason);
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const str = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function tx(pool: pg.Pool, sql: string): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(sql);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
// OGC reads under RLS: the owner role is FORCEd too, so scope every read to the org.
async function ogcRows<T>(pool: pg.Pool, org: string, sql: string, args: unknown[]): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.org_id', $1, true)", [org]);
    const r = await c.query(sql, args);
    await c.query("COMMIT");
    return r.rows as T[];
  } finally {
    c.release();
  }
}
const one = async (pool: pg.Pool, sql: string, args: unknown[]) => ((await pool.query(sql, args)).rowCount ?? 0) > 0;

async function apply(w: WorkerPools, org: string, kind: string, p: Record<string, unknown>, by: string): Promise<void> {
  const I = P.ids(org);
  const principal = async (label: string, type?: string) =>
    one(
      w.kernel,
      `SELECT 1 FROM authz.principals WHERE org_id = $1 AND principal_id = $2 ${type ? "AND principal_type = $3" : ""}`,
      type ? [org, uuid5(label), type] : [org, uuid5(label)],
    );
  const ogcClass = async (id: string) =>
    (await ogcRows<{ center_id: string }>(w.ogc, org, "SELECT center_id FROM class WHERE org_id = $1 AND id = $2", [org, id]))[0];

  switch (kind) {
    case "add_person": {
      const person = {
        id: str(p.id, 64),
        role: str(p.role, 16),
        name: str(p.name),
        email: str(p.email, 254).toLowerCase() || undefined,
        center: str(p.center, 64) || undefined,
      };
      if (!P.isLabel(person.id)) refuse("bad_id");
      if (!P.ROLES.includes(person.role)) refuse("bad_role");
      if (!person.name) refuse("name_required");
      if (person.role !== "learner" && !person.email) refuse("email_required");
      if (person.email && !EMAIL.test(person.email)) refuse("bad_email");
      if (await principal(person.id)) refuse("id_taken");
      if (person.email &&
          (await one(w.iios,
            `SELECT 1 FROM iios_identity_invite WHERE org_id = $1 AND email = $2 AND consumed_at IS NULL
             UNION ALL SELECT 1 FROM iios_identity_link WHERE org_id = $1 AND email = $2`, [org, person.email])))
        refuse("email_in_use");
      if (person.role === "learner") {
        const n = Number((await w.kernel.query("SELECT count(*)::int n FROM app.learners WHERE org_id = $1", [org])).rows[0].n);
        if (n >= P.MAX_LEARNERS) refuse("learner_cap");
      }
      if (person.role === "staff") {
        if (!person.center) refuse("center_required");
        if (!(await one(w.kernel, "SELECT 1 FROM app.centers WHERE org_id = $1 AND center_id = $2", [org, I.center(person.center)])))
          refuse("unknown_center");
      }
      // Same natural person as an existing principal (e.g. the owner who is also a parent)?
      let personId = uuid5(`person:${org}:${person.id}`);
      const same = str(p.samePersonAs, 64);
      if (same) {
        const r = await w.kernel.query(
          "SELECT person_id FROM authz.principal_persons WHERE org_id = $1 AND principal_id = $2", [org, uuid5(same)]);
        if (!r.rows[0]) refuse("unknown_same_person");
        personId = r.rows[0].person_id;
      }
      const learners = Array.isArray(p.learners) ? p.learners.map((x) => str(x, 64)).filter(Boolean) : [];
      if (person.role === "guardian") {
        if (learners.length === 0) refuse("guardian_needs_learner");
        for (const l of learners) if (!(await principal(l, "learner"))) refuse("unknown_learner");
      }
      await tx(w.kernel, P.kernelAddPerson(org, person, personId, uuid5(by)));
      await tx(w.ogc, P.ogcAddPerson(org, person));
      if (person.email) await pgIdentityStore(w.iios).invite({ orgId: org, principalId: person.id, email: person.email, invitedBy: `ui:${by}` });
      for (const l of learners)
        await w.iios.query(
          `INSERT INTO iios_guardian_claim (org_id, guardian, learner, guardian_name, claimed_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT DO NOTHING`, [org, person.id, l, person.name, by]);
      return;
    }
    case "add_class": {
      const k = {
        id: str(p.id, 64),
        name: str(p.name),
        center: str(p.center, 64),
        teacher: str(p.teacher, 64) || undefined,
        course: str(p.course, 64) || undefined,
      };
      if (!P.isLabel(k.id)) refuse("bad_id");
      if (!k.name) refuse("name_required");
      if (await ogcClass(k.id)) refuse("id_taken");
      if (!(await one(w.kernel, "SELECT 1 FROM app.centers WHERE org_id = $1 AND center_id = $2", [org, I.center(k.center)])))
        refuse("unknown_center");
      if (k.teacher && !(await principal(k.teacher, "teacher"))) refuse("unknown_teacher");
      if (k.course && (await ogcRows(w.ogc, org, "SELECT 1 FROM course WHERE org_id = $1 AND id = $2", [org, k.course])).length === 0)
        refuse("unknown_course");
      await tx(w.kernel, P.kernelAddClass(org, k));
      await tx(w.ogc, P.ogcAddClass(org, k));
      return;
    }
    case "set_class_teacher": {
      const klass = str(p.class, 64);
      const teacher = str(p.teacher, 64);
      const c = await ogcClass(klass);
      if (!c) refuse("unknown_class");
      if (!(await principal(teacher, "teacher"))) refuse("unknown_teacher");
      await tx(w.kernel, P.kernelSetTeacher(org, klass, c!.center_id, teacher));
      await tx(w.ogc, P.ogcSetTeacher(org, klass, teacher));
      return;
    }
    case "add_to_class":
    case "remove_from_class": {
      const klass = str(p.class, 64);
      const learner = str(p.learner, 64);
      const c = await ogcClass(klass);
      if (!c) refuse("unknown_class");
      if (!(await principal(learner, "learner"))) refuse("unknown_learner");
      if (kind === "add_to_class") {
        await tx(w.kernel, P.kernelEnroll(org, klass, c!.center_id, learner));
        await tx(w.ogc, P.ogcEnroll(org, klass, learner));
      } else {
        await tx(w.kernel, P.kernelUnenroll(org, klass, learner));
        await tx(w.ogc, P.ogcUnenroll(org, klass, learner));
      }
      return;
    }
    case "deactivate_person": {
      const id = str(p.id, 64);
      if (!(await principal(id))) refuse("unknown_person");
      if (id === by) refuse("cannot_deactivate_self");
      await tx(w.kernel, P.kernelDeactivate(org, id, by));
      await tx(w.ogc, P.ogcDeactivate(org, id));
      await w.iios.query("DELETE FROM iios_identity_link WHERE org_id = $1 AND principal_id = $2", [org, id]);
      await w.iios.query(
        "UPDATE iios_identity_invite SET consumed_at = now() WHERE org_id = $1 AND principal_id = $2 AND consumed_at IS NULL", [org, id]);
      await w.iios.query("DELETE FROM iios_guardian_claim WHERE org_id = $1 AND guardian = $2 AND verified_at IS NULL", [org, id]);
      return;
    }
    case "open_center": {
      // OGC-ADR-051: the center wizard. Re-checked here against the current directory.
      const DUTIES = ["manager", "staff", "teacher"];
      const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []);
      const c = {
        id: str(p.id, 64),
        name: str(p.name, 80),
        address: str(p.address, 200),
        phone: str(p.phone, 20),
        hours: str(p.hours, 120),
        rooms: arr(p.rooms, 20).map((r) => ({ name: str((r as Record<string, unknown>)?.name, 40), capacity: Number((r as Record<string, unknown>)?.capacity) })),
        staff: arr(p.staff, 30).map((s) => ({ id: str((s as Record<string, unknown>)?.id, 64), duty: str((s as Record<string, unknown>)?.duty, 16) })),
        courses: arr(p.courses, 20).map((x) => str(x, 64)).filter(Boolean),
      };
      if (!P.isLabel(c.id)) refuse("bad_id");
      if (c.name.length < 2) refuse("name_required");
      if (!/^[0-9 +().-]{0,20}$/.test(c.phone)) refuse("bad_phone");
      if (await one(w.kernel, "SELECT 1 FROM app.centers WHERE org_id = $1 AND center_id = $2", [org, I.center(c.id)])) refuse("id_taken");
      const names = (await ogcRows<{ name: string }>(w.ogc, org, "SELECT name FROM center WHERE org_id = $1", [org])).map((r) => r.name.toLowerCase());
      if (names.includes(c.name.toLowerCase())) refuse("name_taken");
      const roomNames = new Set<string>();
      for (const r of c.rooms) {
        if (!r.name || !Number.isInteger(r.capacity) || r.capacity < 1 || r.capacity > 200) refuse("bad_room");
        if (roomNames.has(r.name.toLowerCase())) refuse("duplicate_room");
        roomNames.add(r.name.toLowerCase());
      }
      const seen = new Set<string>();
      for (const s of c.staff) {
        if (!P.isLabel(s.id) || !DUTIES.includes(s.duty) || seen.has(s.id)) refuse("bad_staff");
        seen.add(s.id);
        if (!(await principal(s.id, s.duty === "teacher" ? "teacher" : "staff"))) refuse("unknown_person");
      }
      for (const k of c.courses)
        if ((await ogcRows(w.ogc, org, "SELECT 1 FROM course WHERE org_id = $1 AND id = $2", [org, k])).length === 0) refuse("unknown_course");
      await tx(w.kernel, P.kernelOpenCenter(org, c));
      await tx(w.ogc, P.ogcOpenCenter(org, c, by));
      return;
    }
    case "link_guardian_ogc": {
      // Enqueued by IIOS right after the kernel verified the link (D-14): mirror it into OGC.
      const guardian = str(p.guardian, 64);
      const learner = str(p.learner, 64);
      const ok = await one(w.kernel,
        `SELECT 1 FROM authz.guardian_links WHERE org_id = $1 AND guardian_id = $2 AND learner_id = $3
           AND verified_at IS NOT NULL AND revoked_at IS NULL`, [org, uuid5(guardian), uuid5(learner)]);
      if (!ok) refuse("link_not_verified");
      const name = (await w.iios.query(
        "SELECT guardian_name FROM iios_guardian_claim WHERE org_id = $1 AND guardian = $2 AND learner = $3", [org, guardian, learner]))
        .rows[0]?.guardian_name;
      await tx(w.ogc, P.ogcGuardianLink(org, guardian, learner, name));
      return;
    }
    default:
      refuse("bad_kind");
  }
}

/** Apply up to `max` pending requests, oldest first. Returns what happened, for logs and tests. */
export async function processPending(w: WorkerPools, max = 50): Promise<{ id: string; state: string; error?: string }[]> {
  const out: { id: string; state: string; error?: string }[] = [];
  const pending = await w.iios.query(
    "SELECT id, org_id, kind, payload, requested_by FROM iios_directory_request WHERE state = 'pending' ORDER BY id LIMIT $1", [max]);
  for (const r of pending.rows) {
    let state = "applied";
    let error: string | undefined;
    try {
      await apply(w, r.org_id, r.kind, r.payload ?? {}, r.requested_by);
    } catch (e) {
      state = "rejected";
      error = e instanceof Refused ? e.message : `internal: ${String((e as Error).message ?? e).slice(0, 200)}`;
    }
    await w.iios.query(
      "UPDATE iios_directory_request SET state = $2, error = $3, done_at = now() WHERE id = $1", [r.id, state, error ?? null]);
    out.push({ id: String(r.id), state, ...(error ? { error } : {}) });
  }
  return out;
}

const isMain = (() => {
  try {
    return /directory-?worker\.(m?js|ts)$/i.test(process.argv[1] ?? "") && !process.env.VITEST;
  } catch {
    return false;
  }
})();

if (isMain) {
  const need = (k: string) => process.env[k] || (console.error(`directory-worker: ${k} is required`), process.exit(2));
  const secrets = readFileSync(process.env.OGC_IIOS_SECRETS ?? "/etc/ogc/iios-kernel.secrets", "utf8");
  const pw = /^PW_BOOTSTRAP=(.*)$/m.exec(secrets)?.[1]?.trim();
  if (!pw) {
    console.error("directory-worker: no PW_BOOTSTRAP in the kernel secrets file");
    process.exit(2);
  }
  const w: WorkerPools = {
    iios: new pg.Pool({ connectionString: need("IIOS_MOCK_DATABASE_URL") as string, max: 2 }),
    kernel: new pg.Pool({ host: "127.0.0.1", port: Number(process.env.OGC_IIOS_PORT ?? 5433), database: "dak", user: "bootstrap", password: pw, max: 2 }),
    ogc: new pg.Pool({ connectionString: need("DATABASE_URL_MIGRATE") as string, max: 2 }),
  };
  try {
    await migrate(w.iios); // the queue tables exist even if ogc-iios has not restarted yet
    const done = await processPending(w);
    for (const d of done) console.log(`directory-worker: #${d.id} ${d.state}${d.error ? ` (${d.error})` : ""}`);
  } finally {
    await Promise.all([w.iios.end(), w.kernel.end(), w.ogc.end()]);
  }
}
