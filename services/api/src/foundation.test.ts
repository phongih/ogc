// Foundation on a real PostgreSQL (ADR-040 §4): migrations, DAK + row-level security, append-only
// audit, idempotency — each checked as the application role, never as the owner.
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "./db.js";
import { idempotent } from "./idempotency.js";
import { migrate, MIGRATIONS_DIR } from "./migrate.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const ORG_A = "00000000-0000-4000-8000-000000000001";
const ORG_B = "00000000-0000-4000-8000-000000000002";
const scope = (orgId: string) => ({ orgId, principalId: "p-test", requestId: "r-test" });
const row = (orgId: string, action: string) => ({
  org_id: orgId,
  principal_id: "p-test",
  request_id: "r-test",
  iios_request_id: null,
  action,
  resource: JSON.stringify({}),
  outcome: "allowed" as const,
  reason: null,
  before_hash: null,
  after_hash: null,
});

describe.skipIf(!hasPg)("foundation — PostgreSQL", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await freshDb();
  });
  afterAll(async () => {
    await t?.drop();
  });

  describe("migrations", () => {
    it("a second run applies nothing", async () => {
      expect(await migrate(t.ownerUrl, MIGRATIONS_DIR)).toEqual({
        applied: [],
        already: [
          "0001_foundation.sql",
          "0002_schedule_attendance.sql",
          "0003_makeup.sql",
          "0004_workforce.sql",
          "0005_admissions.sql",
          "0006_billing.sql",
          "0007_partners.sql",
          "0008_partner_settlements.sql",
          "0009_course_studio.sql",
          "0010_class_courses.sql",
          "0011_placement.sql",
          "0012_decision_engine.sql",
          "0013_speaking_review.sql",
          "0014_growth.sql",
          "0015_showcase.sql",
          "0016_brand_profile.sql",
          "0017_gamification.sql",
          "0018_mission_box.sql",
          "0019_appearance.sql",
          "0020_appearance_video.sql",
          "0021_setup_wizard.sql",
          "0022_business.sql",
          "0023_bank_transactions.sql",
          "0024_tuition_autopay.sql",
          "0025_signup_request.sql",
          "0026_annual_upgrade.sql",
          "0027_course_cover.sql",
          "0028_course_assignment.sql",
          "0029_school_mascot.sql",
          "0030_reward_shop.sql",
          "0031_word_review.sql",
          "0032_letters.sql",
          "0033_zalo_notify.sql",
          "0034_lead_contact.sql",
          "0035_brand_logo_moods.sql",
          "0036_member_avatar.sql",
          "0037_engine_default_rules.sql",
          "0038_absence_excuse.sql",
          "0039_live_class.sql",
          "0040_live_answer.sql",
          "0041_catalog_course.sql",
          "0042_public_address.sql",
          "0043_study_pass.sql",
          "0044_live_display.sql",
          "0045_class_report_notice.sql",
          "0046_org_package.sql",
          "0047_k12_school.sql",
          "0048_k12_standards.sql",
          "0049_member_removed.sql",
          "0050_k12_content_standard.sql",
          "0051_k12_timetable.sql",
          "0052_k12_homeroom_attendance.sql",
          "0053_k12_managebac.sql",
          "0054_k12_preset_ap.sql",
          "0055_k12_ext_people.sql",
          "0056_k12_homeroom_regrade.sql",
          "0057_k12_dpa_and_cap.sql",
          "0058_k12_mb_students.sql",
          "0059_k12_mb_sync.sql",
          "0060_k12_photos_phones.sql",
          "0061_k12_positions.sql",
          "0062_k12_course.sql",
          "0063_k12_units.sql",
          "0064_k12_class_course.sql",
          "0065_k12_mb_units_tasks.sql",
          "0066_k12_qa_role.sql",
          "0067_staff_access.sql",
          "0068_k12_ext_staff.sql",
          "0069_k12_criteria_subject_lead.sql",
          "0070_k12_frames_plans.sql",
          "0071_k12_task_links.sql",
          "0072_k12_results.sql",
          "0073_k12_grading.sql",
          "0074_k12_term_grades.sql",
          "0075_k12_report_periods.sql",
          "0076_k12_report_release.sql",
          "0077_k12_report_atl_letter.sql",
          "0078_k12_report_core.sql",
          "0079_k12_qa_thresholds.sql",
          "0080_k12_qa_report.sql",
          "0081_k12_contact_book.sql",
          "0082_k12_conduct.sql",
          "0083_k12_awards.sql",
          "0084_k12_school_fees.sql",
          "0085_gdpt_marks.sql",
          "0086_hoc_ba.sql",
          "0087_student_profile.sql",
          "0088_mb_homeroom_attendance.sql",
          "0089_attendance_rules.sql",
          "0090_mb_class_attendance.sql",
          "0091_task_dropbox.sql",
          "0092_mb_behaviour.sql",
          "0093_portfolio.sql",
          "0094_k12_workforce.sql",
          "0095_ib_advisors.sql",
          "0096_ib_core.sql",
          "0097_ib_projects.sql",
          "0098_portfolio_posts.sql",
          "0099_portfolio_tags.sql",
          "0100_workforce_duties.sql",
          "0101_workforce_scenarios.sql",
          "0102_workforce_hiring.sql",
          "0103_site.sql",
          "0104_site_news.sql",
          "0105_site_events.sql",
          "0106_site_review.sql",
          "0107_site_wp_import.sql",
          "0108_site_wp_import_2.sql",
          "0109_site_domain.sql",
          "0110_k12_conferences.sql",
          "0111_k12_conference_mail.sql",
          "0112_k12_conference_mail_cancel.sql",
          "0113_guardian_phone_manual.sql",
          "0114_chat.sql",
          "0115_chat_files_digest.sql",
          "0116_chat_records.sql",
        ],
      });
    });
    it("a migration edited after it was applied stops the run", async () => {
      const dir = await mkdtemp(join(tmpdir(), "ogc-mig-"));
      await cp(MIGRATIONS_DIR, dir, { recursive: true });
      const f = join(dir, "0001_foundation.sql");
      await writeFile(f, `${await readFile(f, "utf8")}\n-- edited\n`);
      await expect(migrate(t.ownerUrl, dir)).rejects.toThrow(/changed after it was applied/);
    });
  });

  describe("DAK + row-level security (as ogc_app)", () => {
    it("the application role is not the owner and cannot bypass RLS", async () => {
      const r = await sql<{ bypass: boolean; owner: string }>`
        select (select rolbypassrls from pg_roles where rolname = current_user) as bypass,
               (select tableowner from pg_tables where tablename = 'audit_event') as owner`.execute(
        t.app,
      );
      expect(r.rows[0]).toEqual({ bypass: false, owner: "ogc_owner" });
    });

    it("each organization sees only its own rows; no scope sees nothing", async () => {
      await withTenant(t.app, scope(ORG_A), (tx) =>
        tx.insertInto("audit_event").values(row(ORG_A, "a.one")).execute(),
      );
      await withTenant(t.app, scope(ORG_B), (tx) =>
        tx.insertInto("audit_event").values(row(ORG_B, "b.one")).execute(),
      );
      const seenA = await withTenant(t.app, scope(ORG_A), (tx) =>
        tx.selectFrom("audit_event").select(["org_id", "action"]).execute(),
      );
      expect(seenA.map((r) => r.action)).toEqual(["a.one"]);
      // A query that "forgets" its filter, outside the DAK: nothing.
      const unscoped = await t.app.selectFrom("audit_event").selectAll().execute();
      expect(unscoped).toEqual([]);
    });

    it("a write for another organization is refused by the database", async () => {
      await expect(
        withTenant(t.app, scope(ORG_A), (tx) =>
          tx.insertInto("audit_event").values(row(ORG_B, "smuggle")).execute(),
        ),
      ).rejects.toThrow(/row-level security/);
      // The scope ends with the transaction: the next query on the pool is unscoped again.
      expect(await t.app.selectFrom("audit_event").selectAll().execute()).toEqual([]);
    });

    it("the DAK refuses an organization id that is not a uuid", async () => {
      await expect(withTenant(t.app, scope("org-a' or 1=1 --"), async () => 1)).rejects.toThrow(
        /not a uuid/,
      );
    });
  });

  describe("audit is append-only", () => {
    it("update, delete and truncate are refused", async () => {
      const upd = withTenant(t.app, scope(ORG_A), (tx) =>
        tx.updateTable("audit_event").set({ reason: "x" }).where("action", "=", "a.one").execute(),
      );
      await expect(upd).rejects.toThrow(/permission denied|append-only/);
      const del = withTenant(t.app, scope(ORG_A), (tx) => tx.deleteFrom("audit_event").execute());
      await expect(del).rejects.toThrow(/permission denied|append-only/);
      // Even the owner cannot rewrite it: the trigger refuses.
      const owner = (await import("pg")).default;
      const c = new owner.Client({ connectionString: t.ownerUrl });
      await c.connect();
      try {
        await expect(c.query("delete from audit_event")).rejects.toThrow(/append-only/);
        await expect(c.query("truncate audit_event")).rejects.toThrow(/append-only/);
      } finally {
        await c.end();
      }
    });
  });

  describe("idempotency", () => {
    const input = (orgId: string, body: unknown) => ({
      orgId,
      principalId: "p-test",
      key: "key-0001-abcdef",
      route: "POST /v1/test",
      body,
    });

    it("first run works; the same key + body replays; another body is a conflict", async () => {
      let runs = 0;
      const work = async () => ({ status: 201, body: { n: ++runs } });
      const a1 = await withTenant(t.app, scope(ORG_A), (tx) =>
        idempotent(tx, input(ORG_A, { x: 1 }), work),
      );
      expect(a1).toEqual({ kind: "fresh", status: 201, body: { n: 1 } });
      const a2 = await withTenant(t.app, scope(ORG_A), (tx) =>
        idempotent(tx, input(ORG_A, { x: 1 }), work),
      );
      expect(a2).toEqual({ kind: "replay", status: 201, body: { n: 1 } });
      const a3 = await withTenant(t.app, scope(ORG_A), (tx) =>
        idempotent(tx, input(ORG_A, { x: 2 }), work),
      );
      expect(a3).toEqual({ kind: "conflict" });
      expect(runs).toBe(1);
    });

    it("keys are per organization", async () => {
      const b = await withTenant(t.app, scope(ORG_B), (tx) =>
        idempotent(tx, input(ORG_B, { x: 1 }), async () => ({ status: 201, body: { b: true } })),
      );
      expect(b.kind).toBe("fresh");
    });

    it("a failed write leaves no key behind (same transaction)", async () => {
      const k = { ...input(ORG_A, { y: 1 }), key: "key-0002-abcdef" };
      await expect(
        withTenant(t.app, scope(ORG_A), (tx) =>
          idempotent(tx, k, async () => {
            throw new Error("boom");
          }),
        ),
      ).rejects.toThrow("boom");
      const again = await withTenant(t.app, scope(ORG_A), (tx) =>
        idempotent(tx, k, async () => ({ status: 201, body: { ok: 1 } })),
      );
      expect(again.kind).toBe("fresh");
    });
  });
});
