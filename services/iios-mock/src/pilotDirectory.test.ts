// The pilot directory on the IIOS kernel (ops/pilot/directory.mjs → kernel SQL). Applies the
// example directory to a throwaway kernel and proves, as the org session iios-mock uses, that the
// roles derive as intended; that the SQL is idempotent; and that a guardian link verified by the
// same natural person is refused at apply time (D-14), even when validation is bypassed.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { dropKernel, installKernel } from "./kernel/install.js";
import { KernelDirectory } from "./kernel/client.js";
import { CONSENT_PURPOSE, CONSENT_SCOPE, sha256 } from "./consent.js";
// @ts-expect-error — plain .mjs tool (no types)
import { kernelSql, loadDirectory, validate } from "../../../ops/pilot/directory.mjs";
// @ts-expect-error — plain .mjs helper shared with the seed generator (no types)
import { uuid5 } from "../../../ops/iios/gen-seed.mjs";

const EXAMPLE = loadDirectory(
  fileURLToPath(new URL("../../../ops/pilot/example-directory.json", import.meta.url)),
);
const ADMIN_URL = process.env.OGC_TEST_PG_ADMIN_URL ?? "";
if (!ADMIN_URL && process.env.CI) throw new Error("OGC_TEST_PG_ADMIN_URL is required in CI");

// Same derivation as kernel/client.ts (unbound, org-scoped).
const DERIVE = `
  SELECT
    EXISTS(SELECT 1 FROM authz.staff_center_grants g
            WHERE g.staff_id = $1 AND g.capability = 'org.admin'
              AND now() >= g.valid_from AND (g.valid_to IS NULL OR now() < g.valid_to)) AS org_admin,
    CASE
      WHEN EXISTS(SELECT 1 FROM authz.staff_center_grants g WHERE g.staff_id = $1) THEN 'staff'
      WHEN EXISTS(SELECT 1 FROM authz.class_assignments a WHERE a.teacher_id = $1) THEN 'teacher'
      WHEN EXISTS(SELECT 1 FROM authz.guardian_links l WHERE l.guardian_id = $1 AND l.revoked_at IS NULL) THEN 'guardian'
      ELSE NULL
    END AS role`;

describe.skipIf(!ADMIN_URL)("pilot directory on the kernel", () => {
  let admin: pg.Client;
  let org: pg.Client; // iios_app_o_alpha → the example org after the mapping
  let dir: KernelDirectory; // what iios-mock uses (binds with the org key)
  const derive = async (label: string) => {
    const r = await org.query(DERIVE, [uuid5(label)]);
    return { orgAdmin: r.rows[0].org_admin as boolean, role: r.rows[0].role as string | null };
  };

  beforeAll(async () => {
    const installed = await installKernel(ADMIN_URL, "dak");
    const au = new URL(ADMIN_URL);
    au.pathname = "/dak";
    admin = new pg.Client({ connectionString: au.toString() });
    await admin.connect();
    expect(validate(EXAMPLE)).toEqual([]);
    await admin.query(kernelSql(EXAMPLE));
    const u = new URL(ADMIN_URL);
    u.pathname = "/dak";
    u.username = "iios_app_o_alpha";
    u.password = installed.passwords.iios_app_o_alpha;
    org = new pg.Client({ connectionString: u.toString() });
    await org.connect();
    const key = randomBytes(32);
    await admin.query(
      `INSERT INTO authz.principal_keys (org_id, key_id, secret, not_before, not_after)
       VALUES ($1, 'k1', $2, now() - interval '1 hour', now() + interval '1 day') ON CONFLICT DO NOTHING`,
      [EXAMPLE.org.id, key],
    );
    dir = new KernelDirectory({
      host: au.hostname,
      port: Number(au.port || 5432),
      database: "dak",
      orgs: new Map([
        [EXAMPLE.org.id, { role: "iios_app_o_alpha", password: installed.passwords.iios_app_o_alpha, keyId: "k1", key }],
      ]),
    });
  }, 120_000);

  afterAll(async () => {
    await dir?.close();
    await org?.end().catch(() => {});
    await admin?.end().catch(() => {});
    if (ADMIN_URL) await dropKernel(ADMIN_URL, "dak");
  });

  it("roles derive as the directory says (admin = staff + orgAdmin; staff; teacher; guardian)", async () => {
    expect(await derive("owner")).toEqual({ orgAdmin: true, role: "staff" });
    expect(await derive("assistant")).toEqual({ orgAdmin: false, role: "staff" });
    expect(await derive("teacher-1")).toEqual({ orgAdmin: false, role: "teacher" });
    expect(await derive("owner-parent")).toEqual({ orgAdmin: false, role: "guardian" });
  });

  it("the owner's admin and parent principals are one natural person; the link was verified by another", async () => {
    const r = await admin.query(
      `SELECT a.person_id = g.person_id AS same_owner, v.person_id <> g.person_id AS verifier_differs
         FROM authz.guardian_links l
         JOIN authz.principal_persons g ON g.org_id = l.org_id AND g.principal_id = l.guardian_id
         JOIN authz.principal_persons v ON v.org_id = l.org_id AND v.principal_id = l.verified_by
         JOIN authz.principal_persons a ON a.org_id = l.org_id AND a.principal_id = $1
        WHERE l.org_id = $2`,
      [uuid5("owner"), EXAMPLE.org.id],
    );
    expect(r.rows).toEqual([{ same_owner: true, verifier_differs: true }]);
  });

  it("is idempotent: applying again adds nothing", async () => {
    const count = async () =>
      (
        await admin.query(
          `SELECT (SELECT count(*) FROM authz.staff_center_grants WHERE org_id = $1)::int g,
                  (SELECT count(*) FROM authz.class_assignments WHERE org_id = $1)::int a,
                  (SELECT count(*) FROM authz.principals WHERE org_id = $1)::int p`,
          [EXAMPLE.org.id],
        )
      ).rows[0];
    const before = await count();
    await admin.query(kernelSql(EXAMPLE));
    expect(await count()).toEqual(before);
  });

  it("the learner resolves through a bind; the guardian's consent goes through the kernel's record_consent", async () => {
    expect(await dir.resolve(EXAMPLE.org.id, "learner-1")).toEqual({ role: "learner", orgAdmin: false });
    expect(await dir.hasConsent(EXAMPLE.org.id, "learner-1", CONSENT_PURPOSE)).toBe(false);
    const c = { purpose: CONSENT_PURPOSE, scope: CONSENT_SCOPE, version: EXAMPLE.consent.version };
    // a wrong hash (not the text shown) is refused by the kernel (D7-3)
    expect(await dir.recordConsent(EXAMPLE.org.id, "owner-parent", "learner-1", { ...c, sha256: sha256("other text") })).toBe(false);
    // a non-guardian cannot consent
    expect(await dir.recordConsent(EXAMPLE.org.id, "assistant", "learner-1", { ...c, sha256: sha256(EXAMPLE.consent.body) })).toBe(false);
    expect(await dir.recordConsent(EXAMPLE.org.id, "owner-parent", "learner-1", { ...c, sha256: sha256(EXAMPLE.consent.body) })).toBe(true);
    expect(await dir.hasConsent(EXAMPLE.org.id, "learner-1", CONSENT_PURPOSE)).toBe(true);
    expect(await dir.hasConsent(EXAMPLE.org.id, "learner-1", CONSENT_PURPOSE, "owner-parent")).toBe(true);
    // one active consent per guardian/learner/purpose (D7-4)
    expect(await dir.recordConsent(EXAMPLE.org.id, "owner-parent", "learner-1", { ...c, sha256: sha256(EXAMPLE.consent.body) })).toBe(false);
  });

  it("D-14 at apply time: a self-verified guardian link rolls the whole directory back", async () => {
    const bad = structuredClone(EXAMPLE);
    bad.org.id = "9b1f0e5c-1111-4c71-9a05-2e7d4b1c9f81";
    bad.org.kernelRole = "iios_app_o_beta";
    bad.people.find((p: { id: string }) => p.id === "owner-parent").verifiedBy = "owner";
    expect(validate(bad).join(" ")).toMatch(/same natural person/); // the tool refuses it…
    await expect(admin.query(kernelSql(bad))).rejects.toThrow(/AZ_SELF_VERIFY/); // …and so does the SQL
    await admin.query("ROLLBACK").catch(() => {});
    const r = await admin.query("SELECT count(*)::int n FROM authz.principals WHERE org_id = $1", [bad.org.id]);
    expect(r.rows[0].n).toBe(0);
  });
});
