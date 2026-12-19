/*
 * IIOS — guardian consent (A2b-3, OGC-ADR-047 §6). The kernel decides and stores consents
 * (authz.record_consent, bound as the guardian); IIOS shows the exact text and passes its hash.
 */
import { createHash } from "node:crypto";
import type pg from "pg";

export const CONSENT_PURPOSE = "ogc.platform";
export const CONSENT_SCOPE = ["ogc.platform.use"];

export interface ConsentText {
  version: string;
  sha256: string;
  body: string;
}
export interface ConsentTextStore {
  current(orgId: string, purpose: string): Promise<ConsentText | null>;
}
/** What IIOS needs from the kernel (KernelDirectory implements it; tests stub it). */
export interface ConsentKernel {
  hasConsent(orgId: string, learnerSub: string, purpose: string, guardianSub?: string): Promise<boolean>;
  recordConsent(
    orgId: string,
    guardianSub: string,
    learnerSub: string,
    c: { purpose: string; scope: string[]; version: string; sha256: string },
  ): Promise<boolean>;
}

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export function memoryConsentTexts(texts: { orgId: string; purpose: string; version: string; body: string }[]): ConsentTextStore {
  return {
    async current(orgId, purpose) {
      const t = texts.find((x) => x.orgId === orgId && x.purpose === purpose);
      return t ? { version: t.version, sha256: sha256(t.body), body: t.body } : null;
    },
  };
}

export function pgConsentTexts(pool: pg.Pool): ConsentTextStore {
  return {
    async current(orgId, purpose) {
      const r = await pool.query<ConsentText>(
        "select version, sha256, body from iios_consent_text where org_id = $1 and purpose = $2 and is_current",
        [orgId, purpose],
      );
      return r.rows[0] ?? null;
    },
  };
}

// ── consent recorded by the center (OGC-ADR-050) ─────────────────────────────────────────────
export const CONSENT_METHODS = ["paper", "zalo", "in_person", "phone", "other"] as const;
export type ConsentMethod = (typeof CONSENT_METHODS)[number];
export interface CenterConsent {
  learner: string;
  guardianName: string;
  method: ConsentMethod;
  note: string;
  textVersion: string | null;
  recordedBy: string;
  recordedAt: string;
}
/** Consents the center recorded for a parent who has no account. */
export interface CenterConsentStore {
  has(orgId: string, learner: string): Promise<boolean>;
  list(orgId: string): Promise<CenterConsent[]>;
  /** false when an active record already exists. */
  record(orgId: string, c: Omit<CenterConsent, "recordedAt">): Promise<boolean>;
  /** false when there was nothing active to withdraw. */
  revoke(orgId: string, learner: string, by: string): Promise<boolean>;
}

export function memoryCenterConsents(): CenterConsentStore & { rows: (CenterConsent & { orgId: string; revokedAt: string | null })[] } {
  const rows: (CenterConsent & { orgId: string; revokedAt: string | null })[] = [];
  const active = (o: string, l: string) => rows.find((r) => r.orgId === o && r.learner === l && !r.revokedAt);
  return {
    rows,
    async has(o, l) {
      return !!active(o, l);
    },
    async list(o) {
      return rows
        .filter((r) => r.orgId === o && !r.revokedAt)
        .map((r) => ({
          learner: r.learner,
          guardianName: r.guardianName,
          method: r.method,
          note: r.note,
          textVersion: r.textVersion,
          recordedBy: r.recordedBy,
          recordedAt: r.recordedAt,
        }));
    },
    async record(o, c) {
      if (active(o, c.learner)) return false;
      rows.push({ ...c, orgId: o, recordedAt: new Date().toISOString(), revokedAt: null });
      return true;
    },
    async revoke(o, l) {
      const r = active(o, l);
      if (!r) return false;
      r.revokedAt = new Date().toISOString();
      return true;
    },
  };
}

export function pgCenterConsents(pool: pg.Pool): CenterConsentStore {
  return {
    async has(o, l) {
      const r = await pool.query("select 1 from iios_consent_record where org_id = $1 and learner = $2 and revoked_at is null", [o, l]);
      return (r.rowCount ?? 0) > 0;
    },
    async list(o) {
      const r = await pool.query<CenterConsent>(
        `select learner, guardian_name as "guardianName", method, note, text_version as "textVersion",
                recorded_by as "recordedBy", recorded_at as "recordedAt"
           from iios_consent_record where org_id = $1 and revoked_at is null order by recorded_at`,
        [o],
      );
      return r.rows.map((x) => ({ ...x, recordedAt: new Date(x.recordedAt).toISOString() }));
    },
    async record(o, c) {
      const r = await pool.query(
        `insert into iios_consent_record (org_id, learner, guardian_name, method, note, text_version, recorded_by)
         values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing`,
        [o, c.learner, c.guardianName, c.method, c.note, c.textVersion, c.recordedBy],
      );
      return (r.rowCount ?? 0) > 0;
    },
    async revoke(o, l, by) {
      const r = await pool.query(
        "update iios_consent_record set revoked_at = now(), revoked_by = $3 where org_id = $1 and learner = $2 and revoked_at is null",
        [o, l, by],
      );
      return (r.rowCount ?? 0) > 0;
    },
  };
}
