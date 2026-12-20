// ops/pilot/directory.mjs — validation rules and generated SQL (no database; the kernel and
// OGC application of the SQL are tested in services/iios-mock and services/api).
// Run: node ops/pilot/test/directory.test.mjs   (exit 0 = all passed)
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, kernelSql, ogcSql, iiosSql, inviteCommands, loadDirectory } from "../directory.mjs";
import { uuid5 } from "../../iios/gen-seed.mjs";

const EXAMPLE = fileURLToPath(new URL("../example-directory.json", import.meta.url));
const base = () => loadDirectory(EXAMPLE);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`PASS  ${name}`); pass++; } catch (e) { console.log(`FAIL  ${name} :: ${e.message}`); fail++; }
};
const has = (errs, re) => { if (!errs.some((e) => re.test(e))) throw new Error(`no error matching ${re}: ${JSON.stringify(errs)}`); };
const mut = (f) => { const d = base(); f(d); return validate(d); };

check("the example directory is valid", () => {
  const e = validate(base());
  if (e.length) throw new Error(e.join("; "));
});
check("D-14: the owner cannot verify their own guardian link (same person)", () => {
  has(mut((d) => (d.people.find((p) => p.id === "owner-parent").verifiedBy = "owner")), /same natural person/);
});
check("verifier must be admin or staff, and must exist; evidence required", () => {
  has(mut((d) => (d.people.find((p) => p.id === "owner-parent").verifiedBy = "teacher-1")), /must be admin or staff/);
  has(mut((d) => (d.people.find((p) => p.id === "owner-parent").verifiedBy = "nobody")), /verifiedBy/);
  has(mut((d) => delete d.people.find((p) => p.id === "owner-parent").evidence), /evidence/);
});
check("one Google account per principal: a shared e-mail is refused", () => {
  has(mut((d) => (d.people.find((p) => p.id === "owner-parent").email = "OWNER@example.com")), /already used by owner/);
});
check("at most 15 learners (ADR-046), even if maxLearners says more", () => {
  const e = mut((d) => {
    d.maxLearners = 50;
    for (let i = 2; i <= 16; i++) {
      d.people.push({ id: `learner-${i}`, person: `learner-${i}`, role: "learner", name: `L${i}` });
      d.classes[0].learners.push(`learner-${i}`);
    }
  });
  has(e, /at most 15/);
});
check("synthetic org id, bad kernel role, bad labels, duplicates are refused", () => {
  has(mut((d) => (d.org.id = "00000000-0000-4000-8000-000000000001")), /synthetic/);
  has(mut((d) => (d.org.kernelRole = "postgres")), /kernelRole/);
  has(mut((d) => (d.people[0].id = "Owner")), /must match/);
  has(mut((d) => (d.centers[0].id = "owner")), /used twice/);
});
check("teachers need a class, learners need a class, classes reference real things", () => {
  has(mut((d) => (d.classes[0].teacher = undefined)), /teacher needs at least one class/);
  has(mut((d) => (d.classes[0].learners = [])), /learner needs at least one class/);
  has(mut((d) => (d.classes[0].center = "c9")), /unknown center/);
  has(mut((d) => (d.classes[0].course = "nope")), /unknown course/);
});
check("kernel SQL: mapping, persons (owner's two principals share one), D-14 guard, uuid bridge", () => {
  const d = base();
  const sql = kernelSql(d);
  if (!sql.includes(`UPDATE iios.org_roles SET org_id = '${d.org.id}' WHERE role_name = 'iios_app_o_alpha'`)) throw new Error("mapping");
  const ownerPerson = uuid5(`person:${d.org.id}:owner`);
  for (const p of ["owner", "owner-parent"])
    if (!sql.includes(`'${uuid5(p)}', '${ownerPerson}'`)) throw new Error(`${p} not linked to the owner's person`);
  if (!sql.includes("AZ_SELF_VERIFY")) throw new Error("no D-14 guard");
  if (!sql.includes(`'${uuid5("owner-parent")}', '${uuid5("learner-1")}', now(), '${uuid5("assistant")}'`)) throw new Error("guardian link");
  if ((sql.match(/WHERE NOT EXISTS/g) ?? []).length < 4) throw new Error("grants not idempotent");
});
check("OGC SQL: scoped to the org, roster, guardian link, a learner without e-mail has no principal", () => {
  const d = base();
  const sql = ogcSql(d);
  if (!sql.includes(`set_config('app.org_id', '${d.org.id}', true)`)) throw new Error("scope");
  if (!sql.includes(`INSERT INTO roster (org_id, class_id, learner_id) VALUES ('${d.org.id}', 'kids-a1-sat', 'learner-1')`)) throw new Error("roster");
  if (!sql.includes(`'learner-1', NULL, 'Child Example'`)) throw new Error("learner principal");
  if (!sql.includes("'owner-parent', 'learner-1', 'Owner Example (parent)'")) throw new Error("guardian link");
});
check("SQL quotes are escaped", () => {
  const d = base();
  d.people[0].name = "O'Brien'; DROP TABLE x; --";
  if (!kernelSql(d).includes("'O''Brien''; DROP TABLE x; --'") && !ogcSql(d).includes("O''Brien")) throw new Error("not escaped");
});
check("invites: one line per person with an e-mail, lower-cased", () => {
  const lines = inviteCommands(base()).trim().split("\n");
  if (lines.length !== 4) throw new Error(`${lines.length} lines`);
  if (!lines.every((l) => l.startsWith("node dist/invite.mjs --org "))) throw new Error("shape");
});
check("CLI through a symlinked release dir (VM 2's `current`) still runs — not a silent no-op", () => {
  const link = join(mkdtempSync(join(tmpdir(), "ogc-dir-")), "current");
  symlinkSync(fileURLToPath(new URL("../../", import.meta.url)), link);
  const r = spawnSync("node", [join(link, "pilot/directory.mjs"), EXAMPLE, "check"], { encoding: "utf8" });
  if (r.status !== 0 || !r.stderr.includes("directory: OK")) throw new Error(`exit ${r.status}: ${r.stderr}`);
  const k = spawnSync("node", [join(link, "pilot/directory.mjs"), EXAMPLE, "kernel"], { encoding: "utf8" });
  if (!k.stdout.includes("BEGIN;") || k.stdout.length < 1000) throw new Error("kernel SQL empty through the symlink");
  const g = spawnSync("node", [join(link, "iios/gen-seed.mjs")], { encoding: "utf8" });
  if (!g.stdout.includes("BEGIN")) throw new Error(`gen-seed silent through the symlink: ${g.stderr}`);
});
check("CLI: check passes on the example; an invalid file exits 1", () => {
  const cli = fileURLToPath(new URL("../directory.mjs", import.meta.url));
  execFileSync("node", [cli, EXAMPLE, "check"], { stdio: "pipe" });
  let code = 0;
  try { execFileSync("node", [cli, "/nonexistent.json", "check"], { stdio: "pipe" }); } catch (e) { code = e.status; }
  if (code !== 2) throw new Error(`exit ${code}`);
});

check("consent: required with learners; hash in the kernel, body in IIOS; a changed text needs a new version", () => {
  has(mut((d) => delete d.consent), /consent.version is required/);
  has(mut((d) => (d.consent.body = "too short")), /at least 200 characters/);
  const d = base();
  const k = kernelSql(d);
  const i = iiosSql(d);
  const h = createHash("sha256").update(d.consent.body, "utf8").digest("hex");
  if (!k.includes(`'ogc.platform', '2026-12-example', '${h}', true`)) throw new Error("kernel consent_texts");
  if (!k.includes("INSERT INTO authz.scopes (catalog_version, scope) VALUES ('cat-2', 'ogc.platform.use')")) throw new Error("scope");
  if (!i.includes(`'${h}', 'TEMPLATE`)) throw new Error("iios body");
  if (!i.includes("changed without a new version") || !k.includes("changed without a new version")) throw new Error("no change guard");
});
check("ADR-056: more org logins are accepted; arbitrary role names are not", () => {
  if (validate({ ...base(), org: { ...base().org, kernelRole: "iios_app_o_platform" } }).length) throw new Error("platform login refused");
  has(mut((d) => (d.org.kernelRole = "iios_app_o_x; drop role")), /kernelRole/);
});
check("ADR-056: the platform organization has admins only, no centers, courses or classes", () => {
  const platform = {
    org: { id: "6b1f0c8e-2d4a-4e7b-9c3f-5a8d2e1b7c90", name: "OGC Platform", kernelRole: "iios_app_o_platform", platform: true },
    centers: [],
    courses: [],
    classes: [],
    people: [{ id: "super-1", person: "super-1", role: "admin", name: "Super Admin", email: "super@example.com" }],
  };
  const e = validate(platform);
  if (e.length) throw new Error(e.join("; "));
  if (!kernelSql(platform).includes("'iios_app_o_platform'")) throw new Error("kernel SQL maps the login");
  has(validate({ ...platform, people: [...platform.people, { id: "t-1", person: "t-1", role: "teacher", name: "T", email: "t@example.com" }] }), /admins only/);
  has(validate({ ...platform, centers: [{ id: "c1", name: "HQ" }] }), /no centers/);
  has(validate({ ...platform, org: { ...platform.org, platform: false } }), /at least one center/);
});
console.log(`\n${pass}/${pass + fail} pilot-directory checks passed`);
process.exit(fail ? 1 : 0);
