// ops/pilot/org-from-draft.mjs — draft checks, the derived directory and the generated SQL (no
// database; the OGC SQL is applied to a real database in services/api/src/orgFromDraft.test.ts).
// Run: node ops/pilot/test/org-from-draft.test.mjs   (exit 0 = all passed)
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDraft, directoryOf, idsOf, kernelOf, ogcOf } from "../org-from-draft.mjs";
import { validate } from "../directory.mjs";

const TOOL = fileURLToPath(new URL("../org-from-draft.mjs", import.meta.url));
const row = () => ({
  org_id: "3f6c1d2a-8b4e-4c71-9a05-2e7d4b1c9f80",
  id: "5b0d3c3e-1111-4222-8333-444455556666",
  kind: "org",
  state: "submitted",
  data: {
    info: { name: "Sunrise English", slug: "sunrise-english", phone: "0901 234 567", taxCode: "0312345678" },
    brand: { primaryColor: "#1a73e8", accentColor: "#f9ab00", tagline: "Learn every day", background: "dawn" },
    admin: { name: "Owner Example", email: "Owner@Example.com" },
    center: { info: { name: "Sunrise — Q1", address: "1 Example St", phone: "0900 000 000", hours: "T2–T7" }, rooms: [{ name: "A", capacity: 10 }] },
  },
});
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`PASS  ${name}`); pass++; } catch (e) { console.log(`FAIL  ${name} :: ${e.message}`); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

check("a submitted draft is provisionable; its directory is valid for directory.mjs", () => {
  ok(checkDraft(row()).length === 0, JSON.stringify(checkDraft(row())));
  const d = directoryOf(row(), "iios_app_o_beta");
  ok(validate(d).length === 0, validate(d).join("; "));
  ok(d.people.length === 1 && d.people[0].role === "admin" && d.people[0].email === "owner@example.com", "one admin, e-mail lower-cased");
  ok(d.org.kernelRole === "iios_app_o_beta", "kernel role kept");
});
check("ids are derived from the draft: stable across runs, distinct per draft", () => {
  ok(idsOf(row()).orgId === idsOf(row()).orgId, "stable");
  const other = { ...row(), id: "5b0d3c3e-1111-4222-8333-444455550000" };
  ok(idsOf(other).orgId !== idsOf(row()).orgId, "distinct");
  ok(/^adm-[0-9a-f]{8}$/.test(idsOf(row()).admin), "admin label");
});
check("only submitted organization drafts; broken data is reported", () => {
  ok(checkDraft({ ...row(), state: "draft" }).some((e) => /only a submitted/.test(e)), "state");
  ok(checkDraft({ ...row(), kind: "center" }).some((e) => /kind/.test(e)), "kind");
  const r = row();
  r.data.info.slug = "Bad Slug";
  r.data.admin.email = "nope";
  const e = checkDraft(r);
  ok(e.some((x) => /slug/.test(x)) && e.some((x) => /admin.email/.test(x)), JSON.stringify(e));
});
check("kernel SQL starts with the guard against taking a login another organization uses", () => {
  const s = kernelOf(row(), "iios_app_o_beta");
  ok(s.indexOf("already serves another organization") < s.indexOf("UPDATE iios.org_roles"), "guard first");
  ok(s.includes("'iios_app_o_beta'"), "role named");
});
check("OGC SQL: directory rows, extras, then the draft marked done in the platform organization", () => {
  const s = ogcOf(row());
  const O = idsOf(row()).orgId;
  for (const part of ["INSERT INTO center", "INSERT INTO staff_member", "UPDATE center SET address = '1 Example St'", "INSERT INTO room", "INSERT INTO brand_profile", "INSERT INTO public_org (slug, org_id, name) VALUES ('sunrise-english'", `{"kind":"preset","id":"dawn"}`, "UPDATE setup_draft SET state = 'done'"])
    ok(s.includes(part), `missing: ${part}`);
  ok(s.includes(`set_config('app.org_id', '${O}'`) && s.includes(`set_config('app.org_id', '${row().org_id}'`), "both org scopes");
  const quoted = row();
  quoted.data.brand.tagline = "it's ours";
  ok(ogcOf(quoted).includes("'it''s ours'"), "quotes escaped");
});
check("CLI: kernel needs an explicit kernel login; check prints the org; a draft state is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "ogc-org-"));
  const f = join(dir, "draft.json");
  writeFileSync(f, JSON.stringify(row()));
  const run = (...a) => spawnSync(process.execPath, [TOOL, f, ...a], { encoding: "utf8" });
  ok(run("kernel").status === 2, "kernel without --kernel-role refused");
  const c = run("check");
  ok(c.status === 0 && c.stderr.includes("Sunrise English") && c.stderr.includes(idsOf(row()).orgId), c.stderr);
  ok(JSON.parse(run("directory", "--kernel-role", "iios_app_o_beta").stdout).org.id === idsOf(row()).orgId, "directory JSON");
  ok(run("invites").stdout.includes("--email owner@example.com"), "invite");
  writeFileSync(f, JSON.stringify({ ...row(), state: "draft" }));
  ok(run("check").status === 1, "draft refused");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
