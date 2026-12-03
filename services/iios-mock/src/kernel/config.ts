// Build a KernelDirectory from the environment (S3c, OGC-ADR-043). Returns undefined when the
// kernel is not configured, so iios-mock falls back to the seed directory (flag off by default).
//
// Env:
//   OGC_IIOS_KERNEL_HOST       — presence enables kernel-backed resolve
//   OGC_IIOS_KERNEL_PORT       — default 5433
//   OGC_IIOS_KERNEL_DB         — default 'dak'
//   OGC_IIOS_KERNEL_ORGS_B64   — base64 of that JSON (preferred on the VM: systemd delivers it as
//                                an env var like IIOS_MOCK_KEY — no quotes to mangle, and the
//                                process never opens a file it may lack permission to read).
//   OGC_IIOS_KERNEL_ORGS_FILE  — path to a file holding that JSON (the process reads it; the file
//                                must be readable by the service user).
//   OGC_IIOS_KERNEL_ORGS       — the JSON inline (handy in tests).
// Precedence: B64 → FILE → inline.
import { readFileSync } from "node:fs";
import { KernelDirectory, type KernelOrg } from "./client.js";

export function kernelFromEnv(env: NodeJS.ProcessEnv): KernelDirectory | undefined {
  const host = env.OGC_IIOS_KERNEL_HOST;
  if (!host) return undefined;
  const raw = env.OGC_IIOS_KERNEL_ORGS_B64
    ? Buffer.from(env.OGC_IIOS_KERNEL_ORGS_B64, "base64").toString("utf8")
    : env.OGC_IIOS_KERNEL_ORGS_FILE
      ? readFileSync(env.OGC_IIOS_KERNEL_ORGS_FILE, "utf8")
      : env.OGC_IIOS_KERNEL_ORGS;
  if (!raw)
    throw new Error("iios-mock: OGC_IIOS_KERNEL_HOST set but none of OGC_IIOS_KERNEL_ORGS_B64 / _FILE / _ORGS given");

  let parsed: Record<string, { role?: string; password?: string; keyId?: string; key?: string }>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("iios-mock: OGC_IIOS_KERNEL_ORGS is not valid JSON");
  }

  const orgs = new Map<string, KernelOrg>();
  for (const [orgId, o] of Object.entries(parsed)) {
    if (!o.role || !o.password || !o.keyId || !o.key)
      throw new Error(`iios-mock: OGC_IIOS_KERNEL_ORGS[${orgId}] needs role, password, keyId, key`);
    const key = Buffer.from(o.key, "base64");
    if (key.length < 32) throw new Error(`iios-mock: OGC_IIOS_KERNEL_ORGS[${orgId}].key must be ≥ 32 bytes`);
    orgs.set(orgId, { role: o.role, password: o.password, keyId: o.keyId, key });
  }
  if (orgs.size === 0) throw new Error("iios-mock: OGC_IIOS_KERNEL_ORGS has no organizations");

  return new KernelDirectory({
    host,
    port: Number(env.OGC_IIOS_KERNEL_PORT ?? 5433),
    database: env.OGC_IIOS_KERNEL_DB ?? "dak",
    orgs,
  });
}
