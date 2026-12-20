#!/usr/bin/env node
// ops/pilot/directory.mjs — the pilot's real directory (OGC-ADR-046 / -047).
//
// ONE private JSON file (kept on the VM, root-only 0600, NEVER in this repository: it holds real
// names and e-mails, children's included) describes the organization, its centers, people and
// classes. This tool validates it and writes, from that single source:
//   check    → validation only (exit 1 with every problem listed)
//   kernel   → SQL for the IIOS kernel (apply as bootstrap): org mapping, persons, principals,
//              role-defining grants, learners, enrollments, guardian links (D-14 enforced)
//   ogc      → SQL for the OGC database (apply as the owner role): centers, courses, teachers,
//              learners, classes, rosters, staff, guardian links
//   iios     → SQL for the IIOS database (apply as the IIOS role): the guardian consent text
//   invites  → the IIOS invite commands (one per person with an e-mail)
//
// Ids: people, centers and classes use short labels ([a-z0-9-], ≤ 64). A person's label IS the
// IIOS principal id (the kernel uuid is uuidv5(label), the bridge iios-mock already uses).
// Rules enforced (ADR-046 / -047): ≤ 15 learners; one e-mail per person (a Google account links
// to ONE principal per org); guardian links verified by an admin/staff principal of a DIFFERENT
// natural person (`person`); no synthetic org id. Idempotent SQL (ON CONFLICT DO NOTHING).
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { uuid5 } from "../iios/gen-seed.mjs";

export const MAX_LEARNERS = 15; // ADR-046 pilot bound
export const CONSENT_PURPOSE = "ogc.platform"; // = services/iios-mock/src/consent.ts
export const CONSENT_SCOPE = "ogc.platform.use";
const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

/** Read a directory file; `consent.file` (relative to it) becomes `consent.body`. */
export function loadDirectory(path) {
  const d = JSON.parse(readFileSync(path, "utf8"));
  if (d?.consent?.file) d.consent.body = readFileSync(resolve(dirname(path), d.consent.file), "utf8");
  return d;
}
const ROLES = new Set(["admin", "staff", "teacher", "learner", "guardian"]);
// Org logins: alpha and beta come with the kernel (p00); more are added with
// ops/iios/add-org-login.sh (OGC-ADR-056), e.g. iios_app_o_platform for the OGC Platform organization.
export const KERNEL_ROLE = /^iios_app_o_[a-z][a-z0-9_]{0,20}$/;
const LABEL = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SYNTHETIC = /^00000000-0000-4000-8000-/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Every problem in the directory, as human-readable lines (empty = valid). */
export function validate(d) {
  const e = [];
  const org = d?.org ?? {};
  if (!UUID.test(org.id ?? "")) e.push("org.id must be a lower-case UUID");
  else if (SYNTHETIC.test(org.id)) e.push("org.id is a synthetic staging id — use a new UUID");
  if (!org.name) e.push("org.name is required");
  if (!KERNEL_ROLE.test(org.kernelRole ?? "")) e.push(`org.kernelRole must be an org login such as iios_app_o_alpha (${KERNEL_ROLE})`);
  // The OGC Platform organization (ADR-056): super admins only — no centers, classes or learners.
  const platform = org.platform === true;
  const cap = Math.min(d?.maxLearners ?? MAX_LEARNERS, MAX_LEARNERS);

  const seen = new Set();
  const label = (kind, id) => {
    if (!LABEL.test(id ?? "")) e.push(`${kind} id "${id}" must match ${LABEL}`);
    else if (seen.has(id)) e.push(`id "${id}" is used twice`);
    else seen.add(id);
  };
  const centers = new Map((d?.centers ?? []).map((c) => (label("center", c.id), [c.id, c])));
  if (centers.size === 0 && !platform) e.push("at least one center is required");
  if (platform) {
    if (centers.size || (d?.classes ?? []).length || (d?.courses ?? []).length) e.push("the platform organization has no centers, courses or classes");
    for (const p of d?.people ?? []) if (p.role !== "admin") e.push(`${p.id}: the platform organization has admins only`);
  }
  for (const c of centers.values()) if (!c.name) e.push(`center ${c.id}: name is required`);
  const courses = new Map((d?.courses ?? []).map((c) => (label("course", c.id), [c.id, c])));
  for (const c of courses.values()) if (!c.code || !c.name) e.push(`course ${c.id}: code and name are required`);

  const people = new Map((d?.people ?? []).map((p) => (label("person", p.id), [p.id, p])));
  const emails = new Map();
  for (const p of people.values()) {
    if (!ROLES.has(p.role)) e.push(`${p.id}: role must be one of ${[...ROLES].join(", ")}`);
    if (!p.name) e.push(`${p.id}: name is required`);
    if (!p.person || !LABEL.test(p.person)) e.push(`${p.id}: "person" (who this human is, e.g. "phong") is required`);
    if (p.email !== undefined) {
      const m = String(p.email).trim().toLowerCase();
      if (!EMAIL.test(m)) e.push(`${p.id}: email is not an e-mail address`);
      else if (emails.has(m))
        e.push(`${p.id}: e-mail ${m} is already used by ${emails.get(m)} — one Google account signs in as ONE principal; use another account`);
      else emails.set(m, p.id);
    }
    if (p.role === "staff" && p.center !== undefined && !centers.has(p.center)) e.push(`${p.id}: unknown center ${p.center}`);
  }
  const of = (role) => [...people.values()].filter((p) => p.role === role);
  if (of("admin").length === 0) e.push("at least one admin is required");
  const learners = of("learner");
  if (learners.length > cap) e.push(`${learners.length} learners — the pilot allows at most ${cap} (ADR-046)`);

  for (const g of of("guardian")) {
    if (!Array.isArray(g.learners) || g.learners.length === 0) e.push(`${g.id}: guardian needs "learners"`);
    for (const l of g.learners ?? [])
      if (people.get(l)?.role !== "learner") e.push(`${g.id}: ${l} is not a learner`);
    const v = people.get(g.verifiedBy);
    if (!v) e.push(`${g.id}: "verifiedBy" must name the admin/staff who verified this guardian in person`);
    else {
      if (v.role !== "admin" && v.role !== "staff") e.push(`${g.id}: verifier ${v.id} must be admin or staff`);
      if (v.person === g.person)
        e.push(`${g.id}: verifier ${v.id} is the same natural person ("${g.person}") — D-14 forbids self-verification; another staff member must verify`);
    }
    if (!g.evidence) e.push(`${g.id}: "evidence" (how the guardian was verified, no personal data) is required`);
  }

  if (learners.length > 0) {
    if (!d?.consent?.version || !/^[A-Za-z0-9._-]{1,40}$/.test(d.consent.version))
      e.push('consent.version is required (e.g. "2026-12-v1") when the directory has learners');
    if (!d?.consent?.body || d.consent.body.trim().length < 200)
      e.push("consent.file must hold the guardian consent text agreed with counsel (at least 200 characters)");
  }

  const classes = new Map((d?.classes ?? []).map((k) => (label("class", k.id), [k.id, k])));
  for (const k of classes.values()) {
    if (!k.name) e.push(`class ${k.id}: name is required`);
    if (!centers.has(k.center)) e.push(`class ${k.id}: unknown center ${k.center}`);
    if (k.teacher !== undefined && people.get(k.teacher)?.role !== "teacher") e.push(`class ${k.id}: ${k.teacher} is not a teacher`);
    if (k.course !== undefined && !courses.has(k.course)) e.push(`class ${k.id}: unknown course ${k.course}`);
    for (const l of k.learners ?? []) if (people.get(l)?.role !== "learner") e.push(`class ${k.id}: ${l} is not a learner`);
  }
  for (const t of of("teacher"))
    if (![...classes.values()].some((k) => k.teacher === t.id))
      e.push(`${t.id}: a teacher needs at least one class (the kernel derives the teacher role from it)`);
  for (const l of learners)
    if (![...classes.values()].some((k) => (k.learners ?? []).includes(l.id)))
      e.push(`${l.id}: a learner needs at least one class`);
  return e;
}

const q = (s) => (s === null || s === undefined ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
const parse = (d) => {
  const people = d.people ?? [];
  const of = (role) => people.filter((p) => p.role === role);
  const O = d.org.id;
  return {
    O,
    people,
    of,
    pid: (label) => uuid5(label),
    center: (id) => uuid5(`center:${O}:${id}`),
    klass: (id) => uuid5(`class:${O}:${id}`),
    person: (h) => uuid5(`person:${O}:${h}`),
  };
};

/** SQL for the IIOS kernel (bootstrap). */
export function kernelSql(d) {
  // Grants and assignments have only a random key: insert once, so a re-run adds nothing.
  const grant = (O, staff, centerId, cap) =>
    `INSERT INTO authz.staff_center_grants (org_id, staff_id, center_id, capability, catalog_version, valid_from) ` +
    `SELECT ${q(O)}, ${q(staff)}, ${centerId}, ${q(cap)}, 'cat-2', now() - interval '1 minute' WHERE NOT EXISTS ` +
    `(SELECT 1 FROM authz.staff_center_grants WHERE org_id = ${q(O)} AND staff_id = ${q(staff)} AND capability = ${q(cap)} ` +
    `AND center_id IS NOT DISTINCT FROM ${centerId} AND valid_to IS NULL);`;
  const { O, people, of, pid, center, klass, person } = parse(d);
  const firstAdmin = pid(of("admin")[0].id);
  const out = [];
  const w = (line) => out.push(line);
  w("-- GENERATED by ops/pilot/directory.mjs from the private pilot directory. Apply as bootstrap.");
  w("BEGIN;");
  w(`UPDATE iios.org_roles SET org_id = ${q(O)} WHERE role_name = ${q(d.org.kernelRole)};`);
  w(`INSERT INTO iios.org_roles (role_name, org_id) VALUES (${q(d.org.kernelRole)}, ${q(O)}) ON CONFLICT (role_name) DO UPDATE SET org_id = EXCLUDED.org_id;`);
  w(`INSERT INTO authz.catalog_versions (version, is_current) VALUES ('cat-2', true) ON CONFLICT (version) DO NOTHING;`);
  for (const c of ["org.admin", "evidence.read", "guardian.verify"])
    w(`INSERT INTO authz.capabilities (catalog_version, capability, grantable) VALUES ('cat-2', ${q(c)}, true) ON CONFLICT DO NOTHING;`);
  for (const p of ["ogc.platform", "progress"])
    w(`INSERT INTO authz.purposes (catalog_version, purpose) VALUES ('cat-2', ${q(p)}) ON CONFLICT DO NOTHING;`);
  w(`INSERT INTO authz.scopes (catalog_version, scope) VALUES ('cat-2', ${q(CONSENT_SCOPE)}) ON CONFLICT DO NOTHING;`);
  if (d.consent?.body) {
    // The kernel keeps only the hash of the exact text; record_consent checks it.
    w(`UPDATE authz.consent_texts SET is_current = false WHERE org_id = ${q(O)} AND purpose = ${q(CONSENT_PURPOSE)} AND version <> ${q(d.consent.version)};`);
    w(`INSERT INTO authz.consent_texts (org_id, purpose, version, text_sha256, is_current) VALUES (${q(O)}, ${q(CONSENT_PURPOSE)}, ${q(d.consent.version)}, ${q(sha256(d.consent.body))}, true) ON CONFLICT (org_id, purpose, version) DO UPDATE SET is_current = true WHERE authz.consent_texts.text_sha256 = EXCLUDED.text_sha256;`);
    w(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM authz.consent_texts WHERE org_id = ${q(O)} AND purpose = ${q(CONSENT_PURPOSE)} AND version = ${q(d.consent.version)} AND text_sha256 <> ${q(sha256(d.consent.body))}) THEN RAISE EXCEPTION 'consent text % changed without a new version', ${q(d.consent.version)}; END IF; END $$;`);
  }
  for (const c of d.centers)
    w(`INSERT INTO app.centers (org_id, center_id, name) VALUES (${q(O)}, ${q(center(c.id))}, ${q(c.name)}) ON CONFLICT DO NOTHING;`);
  for (const k of d.classes ?? [])
    w(`INSERT INTO app.classes (org_id, class_id, center_id, name) VALUES (${q(O)}, ${q(klass(k.id))}, ${q(center(k.center))}, ${q(k.name)}) ON CONFLICT DO NOTHING;`);
  const type = { admin: "staff", staff: "staff", teacher: "teacher", learner: "learner", guardian: "guardian" };
  for (const h of new Set(people.map((p) => p.person)))
    w(`INSERT INTO authz.persons (org_id, person_id, source) VALUES (${q(O)}, ${q(person(h))}, 'pilot-onboarding') ON CONFLICT DO NOTHING;`);
  for (const p of people) {
    w(`-- ${p.id} (${p.role})`);
    w(`INSERT INTO authz.principals (org_id, principal_id, principal_type, label) VALUES (${q(O)}, ${q(pid(p.id))}, ${q(type[p.role])}, ${q(p.id)}) ON CONFLICT DO NOTHING;`);
    w(`INSERT INTO authz.principal_persons (org_id, principal_id, person_id, linked_by) VALUES (${q(O)}, ${q(pid(p.id))}, ${q(person(p.person))}, ${q(firstAdmin)}) ON CONFLICT DO NOTHING;`);
    if (p.role === "admin") w(grant(O, pid(p.id), "NULL::uuid", "org.admin"));
    if (p.role === "admin" || p.role === "staff")
      w(grant(O, pid(p.id), p.role === "staff" ? `${q(center(p.center ?? d.centers[0].id))}::uuid` : "NULL::uuid", "guardian.verify"));
    if (p.role === "learner")
      w(`INSERT INTO app.learners (org_id, learner_id, display_name, learner_code) VALUES (${q(O)}, ${q(pid(p.id))}, ${q(p.name)}, ${q(p.id)}) ON CONFLICT DO NOTHING;`);
  }
  for (const k of d.classes ?? []) {
    if (k.teacher)
      w(
        `INSERT INTO authz.class_assignments (org_id, teacher_id, class_id, center_id, valid_from) ` +
          `SELECT ${q(O)}, ${q(pid(k.teacher))}, ${q(klass(k.id))}, ${q(center(k.center))}, now() - interval '1 minute' WHERE NOT EXISTS ` +
          `(SELECT 1 FROM authz.class_assignments WHERE org_id = ${q(O)} AND teacher_id = ${q(pid(k.teacher))} AND class_id = ${q(klass(k.id))} AND valid_to IS NULL);`,
      );
    for (const l of k.learners ?? [])
      w(`INSERT INTO app.enrollments (org_id, enrollment_id, learner_id, class_id, center_id) VALUES (${q(O)}, ${q(uuid5(`enr:${O}:${l}:${k.id}`))}, ${q(pid(l))}, ${q(klass(k.id))}, ${q(center(k.center))}) ON CONFLICT DO NOTHING;`);
  }
  for (const g of of("guardian"))
    for (const l of g.learners)
      w(`INSERT INTO authz.guardian_links (org_id, guardian_id, learner_id, verified_at, verified_by, evidence_ref) VALUES (${q(O)}, ${q(pid(g.id))}, ${q(pid(l))}, now(), ${q(pid(g.verifiedBy))}, ${q(g.evidence)}) ON CONFLICT DO NOTHING;`);
  // D-14 at the person level, checked inside the same transaction (mirrors verify_guardian_link).
  w(`DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM authz.guardian_links l
              JOIN authz.principal_persons a ON a.org_id = l.org_id AND a.principal_id = l.verified_by
              JOIN authz.principal_persons g ON g.org_id = l.org_id AND g.principal_id = l.guardian_id
             WHERE l.org_id = ${q(O)} AND a.person_id = g.person_id) THEN
    RAISE EXCEPTION 'AZ_SELF_VERIFY: a guardian link is verified by the same natural person';
  END IF;
END $$;`);
  w("COMMIT;");
  return out.join("\n") + "\n";
}

/** SQL for the OGC database (owner role, RLS scope set for the org). */
export function ogcSql(d) {
  const { O, of } = parse(d);
  const name = (id) => d.people.find((p) => p.id === id)?.name;
  const out = [];
  const w = (line) => out.push(line);
  w("-- GENERATED by ops/pilot/directory.mjs from the private pilot directory. Apply as the owner role.");
  w("BEGIN;");
  w(`SELECT set_config('app.org_id', ${q(O)}, true);`);
  for (const c of d.centers) w(`INSERT INTO center (org_id, id, name) VALUES (${q(O)}, ${q(c.id)}, ${q(c.name)}) ON CONFLICT DO NOTHING;`);
  for (const c of d.courses ?? [])
    w(`INSERT INTO course (org_id, id, code, name) VALUES (${q(O)}, ${q(c.id)}, ${q(c.code)}, ${q(c.name)}) ON CONFLICT DO NOTHING;`);
  for (const t of of("teacher"))
    w(`INSERT INTO teacher (org_id, id, principal_id, name) VALUES (${q(O)}, ${q(t.id)}, ${q(t.id)}, ${q(t.name)}) ON CONFLICT DO NOTHING;`);
  for (const l of of("learner"))
    w(`INSERT INTO learner (org_id, id, principal_id, display_name, pays_own_tuition, adult) VALUES (${q(O)}, ${q(l.id)}, ${l.email ? q(l.id) : "NULL"}, ${q(l.name)}, ${l.paysOwnTuition === true}, ${l.adult === true}) ON CONFLICT DO NOTHING;`);
  for (const s of [...of("admin"), ...of("staff")])
    w(`INSERT INTO staff_member (org_id, principal_id, display_name, role) VALUES (${q(O)}, ${q(s.id)}, ${q(s.name)}, ${q(s.role)}) ON CONFLICT DO NOTHING;`);
  for (const k of d.classes ?? []) {
    w(`INSERT INTO class (org_id, id, center_id, name, teacher_id, course_id) VALUES (${q(O)}, ${q(k.id)}, ${q(k.center)}, ${q(k.name)}, ${q(k.teacher)}, ${q(k.course)}) ON CONFLICT DO NOTHING;`);
    for (const l of k.learners ?? []) w(`INSERT INTO roster (org_id, class_id, learner_id) VALUES (${q(O)}, ${q(k.id)}, ${q(l)}) ON CONFLICT DO NOTHING;`);
  }
  for (const g of of("guardian"))
    for (const l of g.learners)
      w(`INSERT INTO guardian_link (org_id, guardian_principal_id, learner_id, guardian_name) VALUES (${q(O)}, ${q(g.id)}, ${q(l)}, ${q(name(g.id)?.slice(0, 80))}) ON CONFLICT DO NOTHING;`);
  w("COMMIT;");
  return out.join("\n") + "\n";
}

/** SQL for the IIOS database: the consent text guardians are shown (its hash is in the kernel). */
export function iiosSql(d) {
  const O = d.org.id;
  const out = [];
  const w = (line) => out.push(line);
  w("-- GENERATED by ops/pilot/directory.mjs from the private pilot directory. Apply as the IIOS role.");
  w("BEGIN;");
  if (d.consent?.body) {
    w(`UPDATE iios_consent_text SET is_current = false WHERE org_id = ${q(O)} AND purpose = ${q(CONSENT_PURPOSE)} AND version <> ${q(d.consent.version)};`);
    w(`INSERT INTO iios_consent_text (org_id, purpose, version, sha256, body, is_current) VALUES (${q(O)}, ${q(CONSENT_PURPOSE)}, ${q(d.consent.version)}, ${q(sha256(d.consent.body))}, ${q(d.consent.body)}, true) ON CONFLICT (org_id, purpose, version) DO NOTHING;`);
    // A version must never change its text: the stored hash has to match the file.
    w(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM iios_consent_text WHERE org_id = ${q(O)} AND purpose = ${q(CONSENT_PURPOSE)} AND version = ${q(d.consent.version)} AND sha256 <> ${q(sha256(d.consent.body))}) THEN RAISE EXCEPTION 'consent text % changed without a new version', ${q(d.consent.version)}; END IF; END $$;`);
  }
  w("COMMIT;");
  return out.join("\n") + "\n";
}

/** IIOS invite commands, run from the IIOS service directory with its env loaded. */
export function inviteCommands(d) {
  return d.people
    .filter((p) => p.email)
    .map(
      (p) =>
        `node dist/invite.mjs --org ${d.org.id} --principal ${p.id} --email ${String(p.email).trim().toLowerCase()} --by pilot-directory`,
    )
    .join("\n") + "\n";
}

// Run as the CLI? Compare REAL paths: on VM 2 the script is reached through the `current` symlink,
// while Node reports the module by its resolved path — a plain string compare silently did nothing.
const isMain = () => {
  try {
    // Bundled into the directory worker (ADR-057), import.meta.url is the bundle: the CLI runs only
    // when this file itself is the program.
    return (
      !!process.argv[1] &&
      /(^|[\\/])directory\.mjs$/.test(process.argv[1]) &&
      realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
};
if (isMain()) {
  const [file, cmd] = process.argv.slice(2);
  if (!file || !["check", "kernel", "ogc", "iios", "invites"].includes(cmd ?? "")) {
    console.error("usage: directory.mjs <pilot-directory.json> check|kernel|ogc|iios|invites");
    process.exit(2);
  }
  let d;
  try {
    d = loadDirectory(file);
  } catch (err) {
    console.error(`directory: cannot read ${file}: ${err.message}`);
    process.exit(2);
  }
  const errors = validate(d);
  if (errors.length) {
    for (const x of errors) console.error(`directory: ${x}`);
    process.exit(1);
  }
  if (cmd === "check") {
    const n = (r) => d.people.filter((p) => p.role === r).length;
    console.error(
      `directory: OK — ${d.org.name}: ${d.centers.length} center(s), ${(d.classes ?? []).length} class(es), ` +
        `${n("admin")} admin, ${n("staff")} staff, ${n("teacher")} teacher(s), ${n("learner")} learner(s), ${n("guardian")} guardian(s)`,
    );
  } else
    process.stdout.write(
      cmd === "kernel" ? kernelSql(d) : cmd === "ogc" ? ogcSql(d) : cmd === "iios" ? iiosSql(d) : inviteCommands(d),
    );
}
