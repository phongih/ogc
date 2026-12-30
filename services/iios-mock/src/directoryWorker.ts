/*
 * Directory worker (OGC-ADR-049). Applies queued directory changes — the only process that holds the
 * IIOS kernel's bootstrap password. Runs as root on VM 2 from a systemd timer (once a minute):
 *
 *   node dist/directory-worker.mjs          # env: IIOS_MOCK_DATABASE_URL, DATABASE_URL_MIGRATE,
 *                                            #      OGC_IIOS_SECRETS (default /etc/ogc/iios-kernel.secrets)
 *
 * Each pending request is re-validated against the CURRENT state (the UI may be stale) with the same
 * rules as the pilot directory tool — ≤ 15 learners (400 with the K-12 package, ADR-084), one e-mail per principal, labels unique,
 * references exist — then applied: kernel (bootstrap) → OGC (owner role) → IIOS (invite, claims).
 * The SQL is idempotent. A refused request is marked `rejected` with a short reason the UI shows.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { migrate, pgStore } from "./pgStore.js";
import { rolePolicy, validateRules } from "./policies.js";
import type { PolicyRule } from "@ogc/contracts";
import { pgIdentityStore } from "./identity.js";
// @ts-expect-error — plain .mjs shared with the directory tool (no types)
import * as P from "../../../ops/pilot/provision.mjs";
// @ts-expect-error — plain .mjs helper (no types)
import { uuid5 } from "../../../ops/iios/gen-seed.mjs";
// @ts-expect-error — plain .mjs tool (no types)
import { iiosSql as dirIiosSql, kernelSql as dirKernelSql, ogcSql as dirOgcSql, validate as dirValidate } from "../../../ops/pilot/directory.mjs";
import { randomBytes, randomUUID } from "node:crypto";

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
/** Run a script that holds its own BEGIN/COMMIT; on error, never hand back an aborted session. */
async function script(pool: pg.Pool, sql: string): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query(sql);
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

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
        // K12-1 (ADR-084): the cap follows the school's package — K-12 400, Language School 15
        // K12-MB-3a: or the school's own limit, set by a super admin
        const pk = await ogcRows<{ packages: string[]; max_learners: number | null }>(w.ogc, org,
          "SELECT packages, max_learners FROM org_package WHERE customer_org = $1", [org]);
        const k12 = pk.some((r) => r.packages.includes("k12"));
        const own = pk.find((r) => r.max_learners)?.max_learners ?? null;
        if (n >= (own ?? (k12 ? P.K12_MAX_LEARNERS : P.MAX_LEARNERS))) refuse("learner_cap");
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
      // AR-1 (owner 27/12): a staff member may come with a role policy ("Basic": no rule), attached
      // before they can sign in — never a moment with the staff role's full access
      const pol = p.policy && typeof p.policy === "object" ? (p.policy as { name?: unknown; rules?: unknown }) : null;
      if (pol && (person.role !== "staff" || typeof pol.name !== "string" || !Array.isArray(pol.rules) ||
          validateRules(org, pol.rules)))
        refuse("bad_policy");
      await tx(w.kernel, P.kernelAddPerson(org, person, personId, uuid5(by)));
      await tx(w.ogc, P.ogcAddPerson(org, person));
      if (pol) {
        const r = await pgStore(w.iios).write(org, (st) =>
          rolePolicy(st, {
            viewer: by, orgId: org, nowIso: new Date().toISOString(),
            newRef: () => `policy-${randomUUID().slice(0, 8)}`,
            viewerIsAdmin: true, // the queue takes requests from org admins only
            target: { principalId: person.id, role: "staff", orgAdmin: false },
          }, String(pol.name), pol.rules as PolicyRule[]));
        if (!r.ok) refuse("bad_policy");
      }
      if (person.email) await pgIdentityStore(w.iios).invite({ orgId: org, principalId: person.id, email: person.email, invitedBy: `ui:${by}` });
      for (const l of learners)
        await w.iios.query(
          `INSERT INTO iios_guardian_claim (org_id, guardian, learner, guardian_name, claimed_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT DO NOTHING`, [org, person.id, l, person.name, by]);
      return;
    }
    case "claim_guardian": {
      // GU-1 (owner 23/12): a parent already in the directory claims more children (siblings).
      // The claim is verified afterwards by another staff member (D-14), as for a new parent.
      const guardian = str(p.guardian, 64);
      const learners = Array.isArray(p.learners) ? p.learners.map((x) => str(x, 64)).filter(Boolean) : [];
      if (!(await principal(guardian, "guardian"))) refuse("unknown_guardian");
      if (learners.length === 0 || learners.length > P.MAX_LEARNERS) refuse("guardian_needs_learner");
      for (const l of learners) if (!(await principal(l, "learner"))) refuse("unknown_learner");
      const name =
        (await w.iios.query("SELECT guardian_name FROM iios_guardian_claim WHERE org_id = $1 AND guardian = $2 LIMIT 1", [org, guardian]))
          .rows[0]?.guardian_name ??
        (await ogcRows<{ display_name: string }>(w.ogc, org, "SELECT guardian_name AS display_name FROM guardian_link WHERE org_id = $1 AND guardian_principal_id = $2 LIMIT 1", [org, guardian]))[0]?.display_name ??
        "";
      for (const l of learners)
        await w.iios.query(
          `INSERT INTO iios_guardian_claim (org_id, guardian, learner, guardian_name, claimed_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT DO NOTHING`, [org, guardian, l, name, by]);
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
    case "add_to_class_many": {
      // K12-MB-3b: the students of one ManageBac class at once (each checked as for add_to_class)
      const klass = str(p.class, 64);
      const learners = Array.isArray(p.learners) ? [...new Set(p.learners.map((x) => str(x, 64)).filter(Boolean))] : [];
      const c = await ogcClass(klass);
      if (!c) refuse("unknown_class");
      if (learners.length === 0 || learners.length > 300) refuse("bad_learners");
      for (const l of learners) if (!(await principal(l, "learner"))) refuse("unknown_learner");
      await tx(w.kernel, learners.map((l) => P.kernelEnroll(org, klass, c!.center_id, l)).join("\n"));
      await tx(w.ogc, learners.map((l) => P.ogcEnroll(org, klass, l)).join("\n"));
      return;
    }
    case "deactivate_person": {
      const id = str(p.id, 64);
      if (!(await principal(id))) refuse("unknown_person");
      if (id === by) refuse("cannot_deactivate_self");
      // owner 30/12: blocked first (no grant resolves from here on), with the e-mail to invite again
      const mail = (await w.iios.query<{ email: string }>(
        `SELECT email FROM iios_identity_link WHERE org_id = $1 AND principal_id = $2 AND email IS NOT NULL
         UNION ALL SELECT email FROM iios_identity_invite WHERE org_id = $1 AND principal_id = $2
         LIMIT 1`, [org, id])).rows[0]?.email ?? null;
      await w.iios.query(
        `INSERT INTO iios_principal_block (org_id, principal_id, email, blocked_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id, principal_id) DO UPDATE SET email = coalesce(EXCLUDED.email, iios_principal_block.email)`,
        [org, id, mail, by]);
      await tx(w.kernel, P.kernelDeactivate(org, id, by));
      await tx(w.ogc, P.ogcDeactivate(org, id));
      await w.iios.query("DELETE FROM iios_identity_link WHERE org_id = $1 AND principal_id = $2", [org, id]);
      // ADR-059: and its Zalo sign-in
      await w.iios.query("DELETE FROM iios_zalo_link WHERE org_id = $1 AND principal_id = $2", [org, id]);
      await w.iios.query("UPDATE iios_zalo_code SET consumed_at = now() WHERE org_id = $1 AND principal_id = $2 AND consumed_at IS NULL", [org, id]);
      await w.iios.query(
        "UPDATE iios_identity_invite SET consumed_at = now() WHERE org_id = $1 AND principal_id = $2 AND consumed_at IS NULL", [org, id]);
      await w.iios.query("DELETE FROM iios_guardian_claim WHERE org_id = $1 AND guardian = $2 AND verified_at IS NULL", [org, id]);
      return;
    }
    case "reactivate_person": {
      // owner 30/12: "Restore access" — grants and classes back, the block lifted, the e-mail invited
      const id = str(p.id, 64);
      const b = (await w.iios.query<{ email: string | null }>(
        "SELECT email FROM iios_principal_block WHERE org_id = $1 AND principal_id = $2", [org, id])).rows[0];
      if (!b) refuse("not_removed");
      if (!(await principal(id))) refuse("unknown_person");
      const email = (str(p.email, 254).toLowerCase() || b!.email || "").toLowerCase();
      if (email && !EMAIL.test(email)) refuse("bad_email");
      if (email && (await one(w.iios,
        `SELECT 1 FROM iios_identity_invite WHERE org_id = $1 AND email = $2 AND consumed_at IS NULL AND principal_id <> $3
         UNION ALL SELECT 1 FROM iios_identity_link WHERE org_id = $1 AND email = $2 AND principal_id <> $3`, [org, email, id])))
        refuse("email_in_use");
      await tx(w.kernel, P.kernelReactivate(org, id));
      await tx(w.ogc, P.ogcReactivate(org, id));
      await w.iios.query("DELETE FROM iios_principal_block WHERE org_id = $1 AND principal_id = $2", [org, id]);
      if (email) await pgIdentityStore(w.iios).invite({ orgId: org, principalId: id, email, invitedBy: `ui:${by}` });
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
    case "provision_org": {
      // OGC-ADR-057: a trial sign-up the platform's super admin approved. IIOS chose the id and the
      // login; `org` (the request's organization) is the OGC Platform organization.
      const O = str(p.orgId, 36);
      const login = str(p.login, 40);
      const name = str(p.name, 80);
      const admin = (p.admin ?? {}) as Record<string, unknown>;
      const center = (p.center ?? {}) as Record<string, unknown>;
      const email = str(admin.email, 254).toLowerCase();
      const trialDays = Math.min(Math.max(Number(p.trialDays) || 14, 1), 90);
      const signupId = str(p.signupId, 36);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(O)) refuse("bad_id");
      if (!/^iios_app_o_[a-z][a-z0-9_]{0,20}$/.test(login)) refuse("bad_login");
      if (name.length < 2) refuse("name_required");
      if (!EMAIL.test(email)) refuse("bad_email");
      if (str(center.name, 80).length < 2) refuse("center_required");
      const adminLabel = `adm-${O.replace(/-/g, "").slice(0, 8)}`;
      const centerId = `ctr-${O.replace(/-/g, "").slice(0, 12)}`; // center ids are unique across organizations
      // The guardian consent text: the platform organization's current one (the standard text OGC
      // agreed with counsel for trial schools), so the school can add learners from day one.
      const text = (
        await w.iios.query("SELECT version, body FROM iios_consent_text WHERE org_id = $1 AND purpose = 'ogc.platform' AND is_current", [org])
      ).rows[0] as { version: string; body: string } | undefined;
      const dir = {
        ...(text ? { consent: { version: text.version, body: text.body } } : {}),
        org: { id: O, name, kernelRole: login },
        maxLearners: P.MAX_LEARNERS,
        centers: [{ id: centerId, name: str(center.name, 80) }],
        courses: [],
        classes: [],
        people: [{ id: adminLabel, person: adminLabel, role: "admin", name: str(admin.name, 120) || email, email }],
      };
      const invalid = dirValidate(dir) as string[];
      if (invalid.length) refuse(`invalid: ${invalid[0]}`.slice(0, 120));
      // a login that already serves this organization keeps working: re-use its secrets
      const prev = (await w.iios.query("SELECT role, password, key_b64 FROM iios_kernel_org WHERE org_id = $1", [O])).rows[0];
      const password: string = prev?.password ?? randomBytes(24).toString("hex");
      const keyHex: string = prev ? Buffer.from(prev.key_b64, "base64").toString("hex") : randomBytes(32).toString("hex");
      await script(w.kernel, P.kernelAddOrgLogin(O, login, password, keyHex));
      await script(w.kernel, dirKernelSql(dir));
      await script(w.ogc, dirOgcSql(dir));
      if (text) await script(w.iios, dirIiosSql(dir));
      const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
      await script(
        w.ogc,
        [
          "BEGIN;",
          `SELECT set_config('app.org_id', ${q(O)}, true);`,
          `UPDATE center SET address = ${q(str(center.address, 200))}, phone = ${q(str(center.phone, 20).replace(/[^0-9 +().-]/g, ""))}, opened_at = coalesce(opened_at, now()), opened_by = coalesce(opened_by, 'trial-signup') WHERE id = ${q(centerId)};`,
          `INSERT INTO center_staff (org_id, center_id, principal_id, duty) VALUES (${q(O)}, ${q(centerId)}, ${q(adminLabel)}, 'manager') ON CONFLICT DO NOTHING;`,
          "COMMIT;",
          // OGC's business record, in the platform organization: a trial customer on the trial plan
          "BEGIN;",
          `SELECT set_config('app.org_id', ${q(org)}, true);`,
          `INSERT INTO biz_plan (org_id, code, name, price_vnd, max_learners, max_centers, description, active, sort, updated_by)
             VALUES (${q(org)}, 'dung-thu', 'Dùng thử', 0, ${P.MAX_LEARNERS}, 1, 'Gói dùng thử ${trialDays} ngày', false, 0, 'trial-signup') ON CONFLICT DO NOTHING;`,
          `INSERT INTO biz_customer (org_id, customer_org, name, status, plan_code, contact_name, contact_email, started_on, trial_ends_on, created_by)
             VALUES (${q(org)}, ${q(O)}, ${q(name)}, 'trial', 'dung-thu', ${q(str(admin.name, 120))}, ${q(email)}, (now() at time zone 'Asia/Ho_Chi_Minh')::date,
                     (now() at time zone 'Asia/Ho_Chi_Minh')::date + ${trialDays}, 'trial-signup') ON CONFLICT DO NOTHING;`,
          signupId
            ? `DO $$ BEGIN IF to_regclass('signup_request') IS NOT NULL THEN
                 UPDATE signup_request SET state = 'provisioned', new_org_id = ${q(O)}, updated_at = now() WHERE id = ${q(signupId)};
               END IF; END $$;`
            : "",
          "COMMIT;",
        ].join("\n"),
      );
      await w.iios.query(
        `INSERT INTO iios_kernel_org (org_id, role, password, key_b64) VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id) DO UPDATE SET role = excluded.role, password = excluded.password, key_b64 = excluded.key_b64`,
        [O, login, password, Buffer.from(keyHex, "hex").toString("base64")],
      );
      await pgIdentityStore(w.iios).invite({ orgId: O, principalId: adminLabel, email, invitedBy: `trial:${by}` });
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
export async function processPending(w: WorkerPools, max = 200): Promise<{ id: string; state: string; error?: string }[]> {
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
