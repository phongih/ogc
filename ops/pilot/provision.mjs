// ops/pilot/provision.mjs — one directory change at a time (OGC-ADR-049, user management UI).
//
// Pure SQL builders shared by the directory worker (services/iios-mock/src/directoryWorker.ts)
// and its tests. Same identities as the pilot directory tool (ops/pilot/directory.mjs):
//   principal uuid = uuidv5(label) · center = uuidv5("center:<org>:<label>") ·
//   class = uuidv5("class:<org>:<label>") · enrollment = uuidv5("enr:<org>:<learner>:<class>")
// so people loaded from the directory file and people added from the UI are the same kind of row.
// Every statement is idempotent. Kernel SQL is applied as bootstrap; OGC SQL as the owner role with
// app.org_id set (the builders include the set_config).
import { randomBytes } from "node:crypto";
import { uuid5 } from "../iios/gen-seed.mjs";

export const ROLES = ["admin", "staff", "teacher", "learner", "guardian"];
export const MAX_LEARNERS = 15; // ADR-046 pilot bound
export const K12_MAX_LEARNERS = 400; // K12-1 (owner 23/12, ADR-084): a school with the K-12 package
const LABEL = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PREFIX = { admin: "adm", staff: "stf", teacher: "tch", learner: "lrn", guardian: "gdn" };

export const q = (s) => (s === null || s === undefined ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
export const isLabel = (s) => typeof s === "string" && LABEL.test(s);
export const newLabel = (kind) => `${PREFIX[kind] ?? kind}-${randomBytes(4).toString("hex")}`;
export const ids = (O) => ({
  principal: (label) => uuid5(label),
  center: (label) => uuid5(`center:${O}:${label}`),
  klass: (label) => uuid5(`class:${O}:${label}`),
  enrollment: (learner, klass) => uuid5(`enr:${O}:${learner}:${klass}`),
});
const KTYPE = { admin: "staff", staff: "staff", teacher: "teacher", learner: "learner", guardian: "guardian" };

const grant = (O, staff, centerSql, cap) =>
  `INSERT INTO authz.staff_center_grants (org_id, staff_id, center_id, capability, catalog_version, valid_from) ` +
  `SELECT ${q(O)}, ${q(staff)}, ${centerSql}, ${q(cap)}, 'cat-2', now() - interval '1 minute' WHERE NOT EXISTS ` +
  `(SELECT 1 FROM authz.staff_center_grants WHERE org_id = ${q(O)} AND staff_id = ${q(staff)} AND capability = ${q(cap)} ` +
  `AND center_id IS NOT DISTINCT FROM ${centerSql} AND (valid_to IS NULL OR valid_to > now()));`;

/**
 * Kernel: a new principal of a natural person. `personId` is the kernel person uuid — a new one
 * for a new human, or the existing one when the same human gets another role (the owner who is
 * also a parent): that is what lets D-14 refuse self-verification later.
 */
export function kernelAddPerson(O, p, personId, linkedBy) {
  const I = ids(O);
  const pid = I.principal(p.id);
  const out = [
    `INSERT INTO authz.persons (org_id, person_id, source) VALUES (${q(O)}, ${q(personId)}, 'ui-onboarding') ON CONFLICT DO NOTHING;`,
    `INSERT INTO authz.principals (org_id, principal_id, principal_type, label) VALUES (${q(O)}, ${q(pid)}, ${q(KTYPE[p.role])}, ${q(p.id)}) ON CONFLICT DO NOTHING;`,
    `INSERT INTO authz.principal_persons (org_id, principal_id, person_id, linked_by) VALUES (${q(O)}, ${q(pid)}, ${q(personId)}, ${q(linkedBy)}) ON CONFLICT DO NOTHING;`,
  ];
  if (p.role === "admin") out.push(grant(O, pid, "NULL::uuid", "org.admin"), grant(O, pid, "NULL::uuid", "guardian.verify"));
  if (p.role === "staff") out.push(grant(O, pid, `${q(I.center(p.center))}::uuid`, "guardian.verify"));
  if (p.role === "learner")
    out.push(
      `INSERT INTO app.learners (org_id, learner_id, display_name, learner_code) VALUES (${q(O)}, ${q(pid)}, ${q(p.name)}, ${q(p.id)}) ON CONFLICT DO NOTHING;`,
    );
  return out.join("\n");
}

/** OGC: the reference row the Platform API reads for this person. */
export function ogcAddPerson(O, p) {
  const out = [`SELECT set_config('app.org_id', ${q(O)}, true);`];
  if (p.role === "teacher")
    out.push(`INSERT INTO teacher (org_id, id, principal_id, name) VALUES (${q(O)}, ${q(p.id)}, ${q(p.id)}, ${q(p.name)}) ON CONFLICT DO NOTHING;`);
  if (p.role === "learner")
    out.push(
      `INSERT INTO learner (org_id, id, principal_id, display_name, pays_own_tuition, adult) VALUES (${q(O)}, ${q(p.id)}, ${p.email ? q(p.id) : "NULL"}, ${q(p.name)}, false, false) ON CONFLICT DO NOTHING;`,
    );
  if (p.role === "admin" || p.role === "staff")
    out.push(`INSERT INTO staff_member (org_id, principal_id, display_name, role) VALUES (${q(O)}, ${q(p.id)}, ${q(p.name)}, ${q(p.role)}) ON CONFLICT DO NOTHING;`);
  return out.join("\n");
}

export function kernelAddClass(O, k) {
  const I = ids(O);
  const out = [
    `INSERT INTO app.classes (org_id, class_id, center_id, name) VALUES (${q(O)}, ${q(I.klass(k.id))}, ${q(I.center(k.center))}, ${q(k.name)}) ON CONFLICT DO NOTHING;`,
  ];
  if (k.teacher) out.push(kernelSetTeacher(O, k.id, k.center, k.teacher));
  return out.join("\n");
}
export function ogcAddClass(O, k) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `INSERT INTO class (org_id, id, center_id, name, teacher_id, course_id) VALUES (${q(O)}, ${q(k.id)}, ${q(k.center)}, ${q(k.name)}, ${q(k.teacher)}, ${q(k.course)}) ON CONFLICT DO NOTHING;`,
  ].join("\n");
}

/**
 * Kernel: a new center (OGC-ADR-051, setup wizard) and, for each staff member or manager working
 * there, the center-scoped capability staff hold (guardian.verify). Teachers get no center grant:
 * a teacher's reach comes from their class assignments.
 */
export function kernelOpenCenter(O, c) {
  const I = ids(O);
  const out = [`INSERT INTO app.centers (org_id, center_id, name) VALUES (${q(O)}, ${q(I.center(c.id))}, ${q(c.name)}) ON CONFLICT DO NOTHING;`];
  for (const s of c.staff ?? [])
    if (s.duty !== "teacher") out.push(grant(O, I.principal(s.id), `${q(I.center(c.id))}::uuid`, "guardian.verify"));
  return out.join("\n");
}
/** OGC: the center with its details, rooms, who works there and the courses it offers. */
export function ogcOpenCenter(O, c, by) {
  const out = [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `INSERT INTO center (org_id, id, name, address, phone, hours, opened_at, opened_by) VALUES (${q(O)}, ${q(c.id)}, ${q(c.name)}, ${q(c.address ?? "")}, ${q(c.phone ?? "")}, ${q(c.hours ?? "")}, now(), ${q(by)}) ON CONFLICT DO NOTHING;`,
  ];
  for (const r of c.rooms ?? [])
    out.push(`INSERT INTO room (org_id, center_id, name, capacity) VALUES (${q(O)}, ${q(c.id)}, ${q(r.name)}, ${Number(r.capacity) | 0}) ON CONFLICT DO NOTHING;`);
  for (const s of c.staff ?? [])
    out.push(`INSERT INTO center_staff (org_id, center_id, principal_id, duty) VALUES (${q(O)}, ${q(c.id)}, ${q(s.id)}, ${q(s.duty)}) ON CONFLICT DO NOTHING;`);
  for (const k of c.courses ?? [])
    out.push(`INSERT INTO center_course (org_id, center_id, course_id) VALUES (${q(O)}, ${q(c.id)}, ${q(k)}) ON CONFLICT DO NOTHING;`);
  return out.join("\n");
}

/** Kernel: end the class's current assignment(s) and assign this teacher. */
export function kernelSetTeacher(O, klass, center, teacher) {
  const I = ids(O);
  const c = I.klass(klass);
  const t = I.principal(teacher);
  return [
    `UPDATE authz.class_assignments SET valid_to = now() WHERE org_id = ${q(O)} AND class_id = ${q(c)} AND teacher_id <> ${q(t)} AND (valid_to IS NULL OR valid_to > now());`,
    `INSERT INTO authz.class_assignments (org_id, teacher_id, class_id, center_id, valid_from) SELECT ${q(O)}, ${q(t)}, ${q(c)}, ${q(I.center(center))}, now() - interval '1 minute' ` +
      `WHERE NOT EXISTS (SELECT 1 FROM authz.class_assignments WHERE org_id = ${q(O)} AND teacher_id = ${q(t)} AND class_id = ${q(c)} AND (valid_to IS NULL OR valid_to > now()));`,
  ].join("\n");
}
export function ogcSetTeacher(O, klass, teacher) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `UPDATE class SET teacher_id = ${q(teacher)} WHERE org_id = ${q(O)} AND id = ${q(klass)};`,
  ].join("\n");
}

export function kernelEnroll(O, klass, center, learner) {
  const I = ids(O);
  return `INSERT INTO app.enrollments (org_id, enrollment_id, learner_id, class_id, center_id) VALUES (${q(O)}, ${q(I.enrollment(learner, klass))}, ${q(I.principal(learner))}, ${q(I.klass(klass))}, ${q(I.center(center))}) ON CONFLICT DO NOTHING;`;
}
export function ogcEnroll(O, klass, learner) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `INSERT INTO roster (org_id, class_id, learner_id) VALUES (${q(O)}, ${q(klass)}, ${q(learner)}) ON CONFLICT DO NOTHING;`,
  ].join("\n");
}
export function kernelUnenroll(O, klass, learner) {
  const I = ids(O);
  return `DELETE FROM app.enrollments WHERE org_id = ${q(O)} AND learner_id = ${q(I.principal(learner))} AND class_id = ${q(I.klass(klass))};`;
}
export function ogcUnenroll(O, klass, learner) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `DELETE FROM roster WHERE org_id = ${q(O)} AND class_id = ${q(klass)} AND learner_id = ${q(learner)};`,
  ].join("\n");
}

/**
 * Kernel: take a person's access away — staff grants and teacher assignments end, guardian links
 * are revoked. The principal stays (history, audit). Their sign-in is removed on the IIOS side.
 */
export function kernelDeactivate(O, label, by) {
  const pid = uuid5(label);
  return [
    `UPDATE authz.staff_center_grants SET valid_to = now() WHERE org_id = ${q(O)} AND staff_id = ${q(pid)} AND (valid_to IS NULL OR valid_to > now());`,
    `UPDATE authz.class_assignments SET valid_to = now() WHERE org_id = ${q(O)} AND teacher_id = ${q(pid)} AND (valid_to IS NULL OR valid_to > now());`,
    `UPDATE authz.guardian_links SET revoked_at = clock_timestamp(), revoked_by = ${q(uuid5(by))} WHERE org_id = ${q(O)} AND guardian_id = ${q(pid)} AND revoked_at IS NULL;`,
  ].join("\n");
}
/**
 * Owner 30/12 ("Restore access"): the grants and class assignments the deactivation ended (they all
 * ended at the same moment, the latest end) start again. Guardian links are not restored: a parent
 * links to the children again and another staff member verifies (D-14).
 */
export function kernelReactivate(O, label) {
  const pid = uuid5(label);
  return [
    `INSERT INTO authz.staff_center_grants (org_id, staff_id, center_id, capability, catalog_version, valid_from) ` +
      `SELECT g.org_id, g.staff_id, g.center_id, g.capability, g.catalog_version, now() - interval '1 minute' ` +
      `FROM authz.staff_center_grants g WHERE g.org_id = ${q(O)} AND g.staff_id = ${q(pid)} ` +
      `AND g.valid_to = (SELECT max(x.valid_to) FROM authz.staff_center_grants x WHERE x.org_id = ${q(O)} AND x.staff_id = ${q(pid)}) ` +
      `AND NOT EXISTS (SELECT 1 FROM authz.staff_center_grants y WHERE y.org_id = g.org_id AND y.staff_id = g.staff_id ` +
      `AND y.capability = g.capability AND y.center_id IS NOT DISTINCT FROM g.center_id AND (y.valid_to IS NULL OR y.valid_to > now()));`,
    `INSERT INTO authz.class_assignments (org_id, teacher_id, class_id, center_id, valid_from) ` +
      `SELECT a.org_id, a.teacher_id, a.class_id, a.center_id, now() - interval '1 minute' ` +
      `FROM authz.class_assignments a WHERE a.org_id = ${q(O)} AND a.teacher_id = ${q(pid)} ` +
      `AND a.valid_to = (SELECT max(x.valid_to) FROM authz.class_assignments x WHERE x.org_id = ${q(O)} AND x.teacher_id = ${q(pid)}) ` +
      `AND NOT EXISTS (SELECT 1 FROM authz.class_assignments y WHERE y.org_id = a.org_id AND y.teacher_id = a.teacher_id ` +
      `AND y.class_id = a.class_id AND (y.valid_to IS NULL OR y.valid_to > now()));`,
  ].join("\n");
}
export function ogcReactivate(O, label) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `DELETE FROM member_removed WHERE org_id = ${q(O)} AND principal_id = ${q(label)};`,
  ].join("\n");
}
export function ogcDeactivate(O, label) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `DELETE FROM guardian_link WHERE org_id = ${q(O)} AND guardian_principal_id = ${q(label)};`,
    // owner 24/12: the Members page leaves removed people out (their rows stay for history)
    `INSERT INTO member_removed (org_id, principal_id) VALUES (${q(O)}, ${q(label)}) ON CONFLICT DO NOTHING;`,
  ].join("\n");
}

/** OGC: the guardian sees the child only once the kernel holds a verified link (set by the worker). */
export function ogcGuardianLink(O, guardian, learner, guardianName) {
  return [
    `SELECT set_config('app.org_id', ${q(O)}, true);`,
    `INSERT INTO guardian_link (org_id, guardian_principal_id, learner_id, guardian_name) VALUES (${q(O)}, ${q(guardian)}, ${q(learner)}, ${q(String(guardianName ?? "").slice(0, 80))}) ON CONFLICT DO NOTHING;`,
  ].join("\n");
}

/**
 * Kernel: one more organization login (ADR-057), as ops/iios/add-org-login.sh does by hand:
 * refuse a login serving another org or an org that already has another login; map it; create or
 * re-password the role; grant iios_app exactly as p00; set the signing key. Apply as bootstrap.
 */
export function kernelAddOrgLogin(O, login, password, keyHex) {
  if (!/^iios_app_o_[a-z][a-z0-9_]{0,20}$/.test(login)) throw new Error("bad login");
  if (!/^[0-9a-f]{32,128}$/.test(password) || !/^[0-9a-f]{64}$/.test(keyHex)) throw new Error("bad secret");
  return [
    "BEGIN;",
    `DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM iios.org_roles WHERE org_id = ${q(O)} AND role_name <> ${q(login)}) THEN
    RAISE EXCEPTION 'organization already signs in through another login';
  END IF;
  IF EXISTS (SELECT 1 FROM iios.org_roles WHERE role_name = ${q(login)} AND org_id <> ${q(O)}) THEN
    RAISE EXCEPTION 'login already serves another organization';
  END IF;
END $$;`,
    `INSERT INTO iios.org_roles (role_name, org_id) VALUES (${q(login)}, ${q(O)}) ON CONFLICT (role_name) DO NOTHING;`,
    `DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${q(login)}) THEN
    EXECUTE format('ALTER ROLE %I LOGIN PASSWORD %L', ${q(login)}, ${q(password)});
  ELSE
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', ${q(login)}, ${q(password)});
  END IF;
END $$;`,
    `GRANT iios_app TO ${login} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;`,
    `INSERT INTO authz.principal_keys (org_id, key_id, secret, not_before, not_after) VALUES (${q(O)}, 'k1', decode(${q(keyHex)}, 'hex'), now() - interval '1 hour', now() + interval '3650 days')
  ON CONFLICT (org_id, key_id) DO UPDATE SET secret = excluded.secret, not_before = excluded.not_before, not_after = excluded.not_after, revoked_at = NULL;`,
    "COMMIT;",
  ].join("\n");
}
