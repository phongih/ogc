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
    async has(jti) {
      const r = await pool.query("select 1 from iios_revoked_grant where jti = $1", [jti]);
      return (r.rowCount ?? 0) > 0;
    },
  };
}
