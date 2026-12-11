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
