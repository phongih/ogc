#!/usr/bin/env bash
# provision-keys.sh — provision per-org dev signing keys for the IIOS kernel and wire iios-mock
# to resolve through it (S3c2, OGC-ADR-043). Synthetic/dev only. Run as root on VM2.
#
# Does, idempotently:
#   1. generate a 32-byte dev signing key per org (once), stored 0600 in the secrets file;
#   2. upsert each key into authz.principal_keys (as bootstrap) so bind_principal validates binds;
#   3. write the kernel org JSON to a root-only file and point iios-mock at it via
#      OGC_IIOS_KERNEL_* in the service EnvironmentFile (the JSON goes in its own file, not the
#      env line, so systemd never reparses its quotes).
#
# After this, restart ogc-iios (the S3c1 build must be live) to activate kernel-backed resolve.
set -euo pipefail
export PATH="/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

SECRETS=${OGC_IIOS_SECRETS:-/etc/ogc/iios-kernel.secrets}
MOCK_ENV=${OGC_IIOS_MOCK_ENV:-/etc/ogc/iios-mock.env}
ORGS_FILE=${OGC_IIOS_ORGS_FILE:-/etc/ogc/iios-kernel-orgs.json}
PGBIN=${OGC_IIOS_PGBIN:-/usr/lib/postgresql/16/bin}
HOST=127.0.0.1
PORT=${OGC_IIOS_PORT:-5433}
DB=dak
# Which organization each kernel org login serves. Defaults: the synthetic staging orgs. For the
# pilot (ADR-046) set OGC_IIOS_ORG_ALPHA to the pilot org id and OGC_IIOS_ORG_BETA=none.
NOVA=${OGC_IIOS_ORG_ALPHA:-00000000-0000-4000-8000-000000000001}
LUMEN=${OGC_IIOS_ORG_BETA:-00000000-0000-4000-8000-000000000002}

[ -r "$SECRETS" ] || { echo "provision-keys: missing $SECRETS (run apply-kernel.sh first)" >&2; exit 2; }
# shellcheck disable=SC1090
. "$SECRETS"
: "${PW_BOOTSTRAP:?provision-keys: PW_BOOTSTRAP missing}"
: "${PW_ALPHA:?provision-keys: PW_ALPHA missing}"
: "${PW_BETA:?provision-keys: PW_BETA missing}"

# 1) per-org signing keys — generate once, 0600, never printed
ensure_key() {
  grep -q "^$1=" "$SECRETS" 2>/dev/null || ( umask 077; printf '%s=%s\n' "$1" "$(openssl rand -hex 32)" >> "$SECRETS" )
}
ensure_key OGC_IIOS_KEY_ALPHA
ensure_key OGC_IIOS_KEY_BETA
# shellcheck disable=SC1090
. "$SECRETS"

# 2) upsert into principal_keys (bootstrap bypasses RLS). Long validity; dev key.
PSQL() { env PGHOST="$HOST" PGPORT="$PORT" PGUSER=bootstrap PGPASSWORD="$PW_BOOTSTRAP" "$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
seed_key() {
  PSQL -c "INSERT INTO authz.principal_keys (org_id, key_id, secret, not_before, not_after)
           VALUES ('$1', 'k1', decode('$2','hex'), now() - interval '1 hour', now() + interval '3650 days')
           ON CONFLICT (org_id, key_id)
           DO UPDATE SET secret = excluded.secret, not_before = excluded.not_before,
                         not_after = excluded.not_after, revoked_at = NULL"
}
seed_key "$NOVA" "$OGC_IIOS_KEY_ALPHA"
[ "$LUMEN" = none ] || seed_key "$LUMEN" "$OGC_IIOS_KEY_BETA"
echo "provision-keys: principal_keys upserted (alpha, beta)"

# 3) build the kernel org JSON and base64-encode it (keys base64 within the JSON). Delivered to
#    iios-mock as an env var via systemd — no on-disk file for the service to open (the earlier
#    root-only file was unreadable by the non-root service user → EACCES crash-loop).
ORGS_B64=$(NOVA="$NOVA" LUMEN="$LUMEN" PW_ALPHA="$PW_ALPHA" PW_BETA="$PW_BETA" \
  KA="$OGC_IIOS_KEY_ALPHA" KB="$OGC_IIOS_KEY_BETA" python3 - <<'PY'
import json, os, sys, binascii
b64 = lambda h: binascii.b2a_base64(binascii.unhexlify(h), newline=False).decode()
orgs = {
    os.environ["NOVA"]:  {"role": "iios_app_o_alpha", "password": os.environ["PW_ALPHA"], "keyId": "k1", "key": b64(os.environ["KA"])},
}
if os.environ["LUMEN"] != "none":
    orgs[os.environ["LUMEN"]] = {"role": "iios_app_o_beta", "password": os.environ["PW_BETA"], "keyId": "k1", "key": b64(os.environ["KB"])}
sys.stdout.write(binascii.b2a_base64(json.dumps(orgs).encode(), newline=False).decode())
PY
)
# Clean up any stale orgs file / FILE pointer from an earlier run of this script.
rm -f "$ORGS_FILE"

# 4) point iios-mock at the kernel via its EnvironmentFile. All values are quote-free; the base64
#    orgs blob carries the role passwords + keys, delivered to the process by systemd.
touch "$MOCK_ENV"
( umask 077
  grep -v '^OGC_IIOS_KERNEL_' "$MOCK_ENV" > "$MOCK_ENV.tmp" 2>/dev/null || true
  mv "$MOCK_ENV.tmp" "$MOCK_ENV"
  {
    echo "OGC_IIOS_KERNEL_HOST=$HOST"
    echo "OGC_IIOS_KERNEL_PORT=$PORT"
    echo "OGC_IIOS_KERNEL_DB=$DB"
    echo "OGC_IIOS_KERNEL_ORGS_B64=$ORGS_B64"
  } >> "$MOCK_ENV"
)
echo "provision-keys: wrote OGC_IIOS_KERNEL_* (ORGS_B64) to $MOCK_ENV"
echo "provision-keys: DONE — restart ogc-iios (S3c1 build) to activate kernel-backed resolve"
