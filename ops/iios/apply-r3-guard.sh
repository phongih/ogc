#!/usr/bin/env bash
# apply-r3-guard.sh — forward-only S2b step: bring IIOS r3 (p01c recovery/onboarding)
# under the existing p02 admission guard. Synthetic/dev only. PENDING 33.S review —
# NOT self-signed. Idempotent / safe to re-run.
#
# Preconditions (established by apply-kernel.sh): a dedicated single-superuser `bootstrap`
# cluster (OB1) carrying the r2-guarded kernel (p00→p01→p01b→p02). This script adds r3:
#   1. p01c_r3_recovery  — vendored, byte-for-byte, from <kernel_sql_dir> (applied as
#      bootstrap; the superuser session bypasses the guard event trigger, K5).
#   2. p02b_r3_guard     — the OGC AZG7 amendment next to this script (ops/iios/sql/),
#      which extends the allowlist, re-baselines drift, and re-asserts the full gate.
#
# Connection: standard libpq env pointed at the IIOS cluster
#   PGHOST=127.0.0.1 PGPORT=5433 PGUSER=bootstrap PGPASSWORD=$PW_BOOTSTRAP
#
# Usage: OGC_IIOS_SECRETS=/etc/ogc/iios-kernel.secrets \
#        PGHOST=127.0.0.1 PGPORT=5433 PGUSER=bootstrap PGPASSWORD=… \
#        apply-r3-guard.sh <kernel_sql_dir>
set -euo pipefail

SQLDIR=${1:?usage: apply-r3-guard.sh <kernel_sql_dir>}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
P02B="$HERE/sql/p02b_r3_guard.sql"
[ -r "$SQLDIR/p01c_r3_recovery.sql" ] || { echo "missing vendored kernel file: $SQLDIR/p01c_r3_recovery.sql" >&2; exit 2; }
[ -r "$P02B" ] || { echo "missing amendment: $P02B" >&2; exit 2; }

PSQL=(psql -X -q -v ON_ERROR_STOP=1)
q() { "${PSQL[@]}" -d dak -tAc "$1"; }

# precondition: the p02 guard must already be present (r2-guarded kernel).
[ "$(q "select count(*) from information_schema.schemata where schema_name='guard'")" = 1 ] \
  || { echo "apply-r3-guard: p02 guard not present on dak — run apply-kernel.sh first" >&2; exit 3; }

# 1) p01c — r3 recovery/onboarding schema + functions. Skip if already applied.
if [ "$(q "select to_regclass('authz.recovery_cases') is not null")" = f ]; then
  "${PSQL[@]}" -d dak -f "$SQLDIR/p01c_r3_recovery.sql" >/dev/null
  echo "apply-r3-guard: p01c r3 recovery/onboarding applied"
else
  echo "apply-r3-guard: authz.recovery_cases present — skip p01c"
fi

# 2) p02b — extend AZG7 for r3, re-snapshot, re-assert the full gate (idempotent).
"${PSQL[@]}" -d dak -f "$P02B" >/dev/null
echo "apply-r3-guard: p02b AZG7 r3 amendment applied + full gate re-asserted green"

echo "apply-r3-guard: DONE (r3 under the admission guard)"
