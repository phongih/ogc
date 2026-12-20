/*
 * Secrets an organization gives OGC (e.g. its SePay webhook key, ADR-055) are stored encrypted:
 * AES-256-GCM with a 32-byte server key (OGC_SECRETS_KEY, hex) that only the API process holds.
 * Stored form: iv (12 bytes) ‖ tag (16 bytes) ‖ ciphertext.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function parseSecretsKey(hex: string | undefined): Buffer | undefined {
  if (!hex) return undefined;
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("OGC_SECRETS_KEY must be 64 hex characters (32 bytes)");
  return Buffer.from(hex, "hex");
}

export function seal(key: Buffer, plain: string, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

/** null when the key is wrong or the box was tampered with. */
export function open(key: Buffer, box: Buffer, aad: string): string | null {
  if (box.length < 29) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, box.subarray(0, 12));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(box.subarray(12, 28));
    return Buffer.concat([d.update(box.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
