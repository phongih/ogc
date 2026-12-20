#!/usr/bin/env bash
# add-org-login.sh NAME ORG_ID — one more organization login in the IIOS kernel (OGC-ADR-056).
#
# The kernel ships two org logins (iios_app_o_alpha, iios_app_o_beta). Each organization signs in
# through its own login, mapped one-to-one in iios.org_roles; the admission guard (p02) requires
# every iios_app_o_* role to be a plain member of iios_app (inherit, no set, no admin) and mapped.
# This script adds iios_app_o_<NAME> for ORG_ID, idempotently, as root on VM 2:
#   1. a password and a 32-byte signing key, generated once, 0600 in the kernel secrets file;
#   2. as bootstrap, in one transaction: refuse if the org already has another login or the login
#      serves another org; map it; create (or re-password) the role; grant iios_app exactly as p00
#      does; upsert the signing key;
#   3. check: the login connects and fails closed without a sealed principal (AZ_NO_PRINCIPAL);
#   4. add the org to OGC_IIOS_KERNEL_ORGS_B64 in the iios-mock env, keeping every other org.
# Then: systemctl restart ogc-iios. Nothing secret is printed.
set -euo pipefail
export PATH="/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

NAME=${1:-}
ORG=${2:-}
[[ "$NAME" =~ ^[a-z][a-z0-9_]{0,20}$ ]] || { echo "usage: add-org-login.sh NAME ORG_ID   (NAME: a-z0-9_, e.g. platform)" >&2; exit 2; }
[[ "$ORG" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo "add-org-login: ORG_ID must be a lower-case uuid" >&2; exit 2; }
ROLE="iios_app_o_${NAME}"
UP=$(printf '%s' "$NAME" | tr 'a-z' 'A-Z')

SECRETS=${OGC_IIOS_SECRETS:-/etc/ogc/iios-kernel.secrets}
MOCK_ENV=${OGC_IIOS_MOCK_ENV:-/etc/ogc/iios-mock.env}
PGBIN=${OGC_IIOS_PGBIN:-/usr/lib/postgresql/16/bin}
HOST=127.0.0.1
PORT=${OGC_IIOS_PORT:-5433}

[ -r "$SECRETS" ] || { echo "add-org-login: missing $SECRETS" >&2; exit 2; }
grep -q '^OGC_IIOS_KERNEL_ORGS_B64=' "$MOCK_ENV" 2>/dev/null || { echo "add-org-login: $MOCK_ENV has no OGC_IIOS_KERNEL_ORGS_B64 (run provision-keys.sh first)" >&2; exit 2; }

# 1) secrets — generated once, never printed
ensure() { grep -q "^$1=" "$SECRETS" || ( umask 077; printf '%s=%s\n' "$1" "$(openssl rand -hex "$2")" >> "$SECRETS" ); }
ensure "PW_${UP}" 24
ensure "OGC_IIOS_KEY_${UP}" 32
# shellcheck disable=SC1090
. "$SECRETS"
PW_VAR="PW_${UP}"; KEY_VAR="OGC_IIOS_KEY_${UP}"
PW="${!PW_VAR}"; KEY="${!KEY_VAR}"
: "${PW_BOOTSTRAP:?add-org-login: PW_BOOTSTRAP missing}"

PSQL() { env PGHOST="$HOST" PGPORT="$PORT" PGUSER=bootstrap PGPASSWORD="$PW_BOOTSTRAP" "$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -d dak "$@"; }

# 2) kernel — one transaction
PSQL <<SQL
BEGIN;
DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM iios.org_roles WHERE org_id = '${ORG}' AND role_name <> '${ROLE}') THEN
    RAISE EXCEPTION 'organization ${ORG} already signs in through another login';
  END IF;
  IF EXISTS (SELECT 1 FROM iios.org_roles WHERE role_name = '${ROLE}' AND org_id <> '${ORG}') THEN
    RAISE EXCEPTION 'login ${ROLE} already serves another organization';
  END IF;
END \$\$;
INSERT INTO iios.org_roles (role_name, org_id) VALUES ('${ROLE}', '${ORG}') ON CONFLICT (role_name) DO NOTHING;
DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
    EXECUTE format('ALTER ROLE %I LOGIN PASSWORD %L', '${ROLE}', '${PW}');
  ELSE
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', '${ROLE}', '${PW}');
  END IF;
END \$\$;
GRANT iios_app TO ${ROLE} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
INSERT INTO authz.principal_keys (org_id, key_id, secret, not_before, not_after)
VALUES ('${ORG}', 'k1', decode('${KEY}', 'hex'), now() - interval '1 hour', now() + interval '3650 days')
ON CONFLICT (org_id, key_id) DO UPDATE SET secret = excluded.secret, not_before = excluded.not_before,
                                           not_after = excluded.not_after, revoked_at = NULL;
COMMIT;
SQL
echo "add-org-login: ${ROLE} mapped to ${ORG}; signing key set"

# 3) the login connects, and fails closed without a sealed principal
probe=$(env PGHOST="$HOST" PGPORT="$PORT" PGUSER="$ROLE" PGPASSWORD="$PW" "$PGBIN/psql" -X -d dak -tAc "select authz.current_principal()" 2>&1 || true)
if echo "$probe" | grep -q "AZ_NO_PRINCIPAL"; then echo "add-org-login: ${ROLE} connects and fails closed (AZ_NO_PRINCIPAL) — OK"
else echo "add-org-login: unexpected probe result for ${ROLE}: $(echo "$probe" | head -1)" >&2; exit 3; fi
viol=$(PSQL -tAc "select count(*) from guard.onboarding_violations()")
[ "$viol" = 0 ] && echo "add-org-login: kernel guard reports no onboarding violations — OK" || { echo "add-org-login: guard reports $viol violation(s)" >&2; exit 3; }

# 4) iios-mock: add this org to the kernel orgs, keep the others
cp -a "$MOCK_ENV" "${MOCK_ENV}.bak-$(date +%Y%m%d%H%M%S)"
ORG="$ORG" ROLE="$ROLE" PW="$PW" KEY="$KEY" MOCK_ENV="$MOCK_ENV" python3 - <<'PY'
import base64, binascii, json, os
path = os.environ["MOCK_ENV"]
lines = open(path).read().splitlines()
i = next(n for n, l in enumerate(lines) if l.startswith("OGC_IIOS_KERNEL_ORGS_B64="))
orgs = json.loads(base64.b64decode(lines[i].split("=", 1)[1]))
orgs[os.environ["ORG"]] = {
    "role": os.environ["ROLE"],
    "password": os.environ["PW"],
    "keyId": "k1",
    "key": base64.b64encode(binascii.unhexlify(os.environ["KEY"])).decode(),
}
lines[i] = "OGC_IIOS_KERNEL_ORGS_B64=" + base64.b64encode(json.dumps(orgs).encode()).decode()
old = os.umask(0o077)
open(path + ".tmp", "w").write("\n".join(lines) + "\n")
os.umask(old)
os.replace(path + ".tmp", path)
print("add-org-login: iios-mock env now serves %d organization(s)" % len(orgs))
PY
echo "add-org-login: DONE — restart ogc-iios to use it"
