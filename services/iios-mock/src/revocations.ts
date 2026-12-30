/* IIOS — revoked grants in the IIOS database (A2b-1b; migration 0003_revocation.sql). */
import type pg from "pg";
import type { RevocationStore } from "./server.js";

export function pgRevocationStore(pool: pg.Pool): RevocationStore {
  return {
    async add(jti, expiresAt) {
      await pool.query(
        "insert into iios_revoked_grant (jti, expires_at) values ($1, $2) on conflict (jti) do nothing",
        [jti, expiresAt],
      );
      // Housekeeping: a revoked grant past its expiry is refused anyway.
      await pool.query("delete from iios_revoked_grant where expires_at < now() - interval '1 day'");
    },
    async blocked(orgId, principalId) {
      const r = await pool.query(
        "select 1 from iios_principal_block where org_id = $1 and principal_id = $2",
        [orgId, principalId],
      );
      return (r.rowCount ?? 0) > 0;
    },
    async removed(orgId) {
      const r = await pool.query<{ principal_id: string; email: string | null; blocked_at: Date }>(
        "select principal_id, email, blocked_at from iios_principal_block where org_id = $1 order by blocked_at desc limit 2000",
        [orgId],
      );
      return r.rows.map((x) => ({ principal: x.principal_id, email: x.email, at: x.blocked_at.toISOString() }));
    },
    async has(jti) {
      const r = await pool.query("select 1 from iios_revoked_grant where jti = $1", [jti]);
      return (r.rowCount ?? 0) > 0;
    },
  };
}
