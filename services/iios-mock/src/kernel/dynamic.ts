// OGC-ADR-057: organizations provisioned while IIOS runs. The directory worker writes each new
// organization's kernel login to iios_kernel_org; IIOS reads that table every few seconds and
// starts serving the new organization — no restart, no interruption for the others.
import type pg from "pg";
import type { KernelDirectory } from "./client.js";

export async function loadKernelOrgs(pool: pg.Pool, kernel: KernelDirectory): Promise<string[]> {
  const r = await pool.query<{ org_id: string; role: string; password: string; key_b64: string }>(
    "select org_id, role, password, key_b64 from iios_kernel_org order by added_at",
  );
  const added: string[] = [];
  for (const o of r.rows) {
    const key = Buffer.from(o.key_b64, "base64");
    if (key.length < 32) continue;
    if (kernel.register(o.org_id, { role: o.role, password: o.password, keyId: "k1", key })) added.push(o.org_id);
  }
  return added;
}

export function watchKernelOrgs(pool: pg.Pool, kernel: KernelDirectory, everyMs = 15_000, log = console.log): () => void {
  const tick = () =>
    loadKernelOrgs(pool, kernel)
      .then((added) => added.forEach((o) => log(`iios-mock: now serving organization ${o} (provisioned)`)))
      .catch(() => undefined);
  void tick();
  const t = setInterval(tick, everyMs);
  t.unref();
  return () => clearInterval(t);
}
