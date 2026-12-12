# OGC-DEPLOY-003 — Pilot cut-over: VM 2 from staging to production (one center)

Status: **draft, not yet run.** Owner-run on VM 2; Claude never runs it (AUTH-017). Implements
ADR-046 (pilot, floor F1–F6) with ADR-047 (Google sign-in, consent). No secrets in this file; every
new secret is generated on the VM with `openssl rand` and never printed.

After this runbook VM 2 **is** production for one center. The staging data is kept (renamed
databases, moved kernel data directory) until the go/no-go review, so the cut-over can be rolled
back (§9). There is no staging environment afterwards.

## 0. Before the day (all must be true)

- [ ] `main` deployed on VM 2 with OGC-DEPLOY-002 and includes #122 (consent, sign-out) and #124
      (kernel in the nightly backup); the backup script reinstalled from that release:
      `sudo install -m 700 /opt/ogc-platform/current/ops/backup/ogc-backup.sh /usr/local/sbin/ogc-backup`.
- [ ] Staging sign-in with Google still works (owner, 2026-12-11).
- [ ] **F3** — the guardian consent text agreed with counsel, as a file on the VM next to the
      directory (e.g. `/etc/ogc/pilot-consent-v1.md`, root 0600). The privacy notice is published
      and its URL is on the Google OAuth consent screen.
- [ ] `main` includes #125 (the directory CLI ran as a silent no-op through the `current` symlink).
- [ ] `/etc/ogc/pilot-directory.json` (root 0600) filled in from `ops/pilot/example-directory.json`
      with a **new** org UUID (`cat /proc/sys/kernel/random/uuid`) and `kernelRole:
      iios_app_o_alpha`; `node $R/ops/pilot/directory.mjs /etc/ogc/pilot-directory.json check` → OK.
      It names a second **staff** person who verifies guardians (D-14), and the owner's parent role
      uses a **different** Google account from the admin role.
- [ ] Every person's Google account is a **Test user** on the OAuth consent screen (Testing mode).
- [ ] A quiet window (~1 h). Nobody uses staging during it.

## How to run the blocks

As root (`sudo -s`). **Each block runs in its own subshell** `( set -Eeuo pipefail … )`, so a
failure stops that block — not your shell — and prints its line. State between blocks lives in
`/root/cutover.env` (written by block 0), which every block sources first. Paste one block, read
its output, then the next.

### Block 0 — state and helpers

```bash
cat > /root/cutover.env <<EOF
TS=$(date -u +%Y%m%dT%H%M%SZ)
R=$(readlink -f /opt/ogc-platform/current)
D=/etc/ogc/pilot-directory.json
EOF
cat >> /root/cutover.env <<'EOF'
T=/root/cutover-$TS
trap 'echo "FAILED at line $LINENO — stop and read the output above"' ERR
setenv() {   # setenv <file> <KEY> <value>  — replace or add one line, keep owner and mode
  local f=$1 k=$2 v=$3; { grep -v "^$k=" "$f" || true; printf '%s=%s\n' "$k" "$v"; } > "$f.new"
  chown --reference="$f" "$f.new"; chmod --reference="$f" "$f.new"; mv "$f.new" "$f"; }
urlget() { python3 -c 'import sys;print([l.split("=",1)[1].strip() for l in open(sys.argv[1]) if l.startswith(sys.argv[2]+"=")][0])' "$1" "$2"; }
role_of() { urlget "$1" "$2" | python3 -c 'import sys;from urllib.parse import urlsplit;print(urlsplit(sys.stdin.read().strip()).username)'; }
seturlpw() { # seturlpw <file> <KEY> <newpw>  — keep the URL, change only its password
  local v; v=$(urlget "$1" "$2" | P="$3" python3 -c 'import os,sys;from urllib.parse import urlsplit,urlunsplit,quote
u=urlsplit(sys.stdin.read().strip());n=u.username+":"+quote(os.environ["P"],safe="")+"@"+u.hostname+(":"+str(u.port) if u.port else "")
print(urlunsplit((u.scheme,n,u.path,u.query,u.fragment)))'); setenv "$1" "$2" "$v"; }
EOF
chmod 600 /root/cutover.env; . /root/cutover.env; echo "TS=$TS  (write it down: rollback needs it)"
```
Run block 0 **once**. Running it again after §1 overwrites `TS`, which rollback (§9) needs.

## 1. Freeze and back up (nothing changes yet)

```bash
( set -Eeuo pipefail; . /root/cutover.env
test "$(hostname)" = ogc && test -d "$R" || { echo "WRONG VM"; exit 1; }
systemctl stop ogc-api ogc-iios
# 1a. databases of the main cluster (nightly script, run now) + a kernel dump
OGC_BACKUP_BUCKET=ogc-backups-pure-girder-515601-g9 /usr/local/sbin/ogc-backup
PWB=$(. /etc/ogc/iios-kernel.secrets; printf '%s' "$PW_BOOTSTRAP")
PGPASSWORD="$PWB" /usr/lib/postgresql/16/bin/pg_dump -h 127.0.0.1 -p 5433 -U bootstrap -Fc dak \
  -f /var/backups/ogc/dak-staging-$TS.dump && chmod 600 /var/backups/ogc/dak-staging-$TS.dump
# 1b. configuration
mkdir -p /root/cutover-$TS && chmod 700 /root/cutover-$TS
cp -a /etc/ogc/api.env /etc/ogc/iios-mock.env /etc/ogc/migrate.env /etc/ogc/iios-kernel.secrets /root/cutover-$TS/
cp -a /etc/nginx/sites-enabled /root/cutover-$TS/nginx-sites-enabled
ls -la /var/backups/ogc | tail -5; ls -la /root/cutover-$TS )
```

## 2. Retire the staging data (kept, renamed)

```bash
( set -Eeuo pipefail; . /root/cutover.env
sudo -u postgres psql -v ON_ERROR_STOP=1 \
  -c "alter database ogc rename to ogc_staging_$TS" \
  -c "alter database iios_mock rename to iios_mock_staging_$TS"
systemctl stop ogc-iios-pg
mv /var/lib/ogc-iios/16/main /var/lib/ogc-iios/16/main.staging-$TS
mv /etc/ogc/iios-kernel.secrets /root/cutover-$TS/iios-kernel.secrets.staging )
```

## 3. F4 — new secrets (generated here, never printed)

```bash
( set -Eeuo pipefail; . /root/cutover.env
APP_ROLE=$(role_of /etc/ogc/api.env DATABASE_URL)               # ogc_app
MIG_ROLE=$(role_of /etc/ogc/migrate.env DATABASE_URL_MIGRATE)   # ogc_owner
IIOS_ROLE=$(role_of /etc/ogc/iios-mock.env IIOS_MOCK_DATABASE_URL)  # iios_mock
echo "roles: $APP_ROLE $MIG_ROLE $IIOS_ROLE"
printf 'APP_ROLE=%s\nMIG_ROLE=%s\nIIOS_ROLE=%s\n' "$APP_ROLE" "$MIG_ROLE" "$IIOS_ROLE" >> /root/cutover.env
for r in "$APP_ROLE" "$MIG_ROLE" "$IIOS_ROLE"; do
  pw=$(openssl rand -hex 24)
  # psql interpolates :"r" / :'p' only in input it reads, not in -c — so feed the statement on stdin
  printf '%s\n' "alter role :\"r\" password :'p';" | sudo -u postgres psql -q -v ON_ERROR_STOP=1 -v r="$r" -v p="$pw"
  case $r in
    "$APP_ROLE")  seturlpw /etc/ogc/api.env DATABASE_URL "$pw" ;;
    "$MIG_ROLE")  seturlpw /etc/ogc/migrate.env DATABASE_URL_MIGRATE "$pw" ;;
    "$IIOS_ROLE") seturlpw /etc/ogc/iios-mock.env IIOS_MOCK_DATABASE_URL "$pw" ;;
  esac
done
CS=$(openssl rand -hex 32)                                      # IIOS client secret (both sides)
setenv /etc/ogc/iios-mock.env IIOS_MOCK_CLIENT_SECRET "$CS"; setenv /etc/ogc/api.env IIOS_CLIENT_SECRET "$CS"
setenv /etc/ogc/iios-mock.env IIOS_MOCK_KEY "$(openssl rand -base64 48 | tr -d '\n')"   # grant signing key
unset pw CS )
```
All staging grants stop working (new signing key). Kernel role passwords and per-org keys are new in
§4 (fresh secrets file).

## 4. New IIOS kernel — no synthetic data

```bash
( set -Eeuo pipefail; . /root/cutover.env
export OGC_IIOS_SECRETS=/etc/ogc/iios-kernel.secrets
cd "$R/ops/iios"
bash provision-cluster.sh                       # → IIOS cluster up on 127.0.0.1:5433 (fresh initdb)
PWB=$(. "$OGC_IIOS_SECRETS"; printf '%s' "$PW_BOOTSTRAP")
PGHOST=127.0.0.1 PGPORT=5433 PGUSER=bootstrap PGPASSWORD="$PWB" bash apply-kernel.sh "$R/services/iios-mock/kernel/sql"
PGHOST=127.0.0.1 PGPORT=5433 PGUSER=bootstrap PGPASSWORD="$PWB" bash verify-kernel.sh   # ALL CHECKS PASS
# NOT seed-kernel.sh (synthetic). The pilot directory instead:
node "$R/ops/pilot/directory.mjs" "$D" check
for k in kernel ogc iios invites; do node "$R/ops/pilot/directory.mjs" "$D" $k > "$T/pilot-$k.out"; done
chmod 600 "$T"/pilot-*.out
PGPASSWORD="$PWB" psql -h 127.0.0.1 -p 5433 -U bootstrap -X -q -v ON_ERROR_STOP=1 -d dak -f "$T/pilot-kernel.out"
ORG=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["org"]["id"])' "$D")
printf 'ORG=%s\n' "$ORG" >> /root/cutover.env
OGC_IIOS_ORG_ALPHA="$ORG" OGC_IIOS_ORG_BETA=none bash provision-keys.sh )   # writes OGC_IIOS_KERNEL_* to iios-mock.env
```

## 5. New OGC and IIOS databases (F2: migrations only, never the seed)

```bash
( set -Eeuo pipefail; . /root/cutover.env
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "create database ogc owner $MIG_ROLE" -c "create database iios_mock owner $IIOS_ROLE"
( set -a; . /etc/ogc/migrate.env; set +a; cd "$R/services/api" && node dist/migrate.mjs )   # applied 18+
( set -a; . /etc/ogc/migrate.env; set +a; psql "$DATABASE_URL_MIGRATE" -X -q -v ON_ERROR_STOP=1 -f "$T/pilot-ogc.out" ) )
```

## 6. Production configuration (F1, F6)

```bash
( set -Eeuo pipefail; . /root/cutover.env
NAME=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["org"]["name"])' "$D")
setenv /etc/ogc/api.env NODE_ENV production
setenv /etc/ogc/api.env OGC_DEV_LOGIN 0
setenv /etc/ogc/api.env IIOS_BACKEND kernel
setenv /etc/ogc/api.env OGC_SIGNIN_ORG_ID "$ORG"
setenv /etc/ogc/api.env OGC_SIGNIN_ORG_NAME "\"$NAME\""
setenv /etc/ogc/iios-mock.env NODE_ENV production
systemctl start ogc-iios                         # production mode: migrates iios_mock 0001–0004
journalctl -u ogc-iios -n 20 --no-pager | grep -E "PRODUCTION mode|Google sign-in on|kernel"
( set -a; . /etc/ogc/iios-mock.env; set +a; psql "$IIOS_MOCK_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -f "$T/pilot-iios.out" )
( set -a; . /etc/ogc/iios-mock.env; set +a; cd "$R/services/iios-mock" && bash "$T/pilot-invites.out" )
systemctl start ogc-api
systemctl is-active ogc-iios ogc-api ogc-iios-pg   # active ×3
# nginx default server (F6)
cp "$R/ops/nginx/ogc-default-deny.conf" /etc/nginx/conf.d/00-ogc-default-deny.conf
nginx -t && systemctl reload nginx )
```
If `nginx -t` reports a duplicate `default_server`, remove that flag from the other `listen` line
first. If Google's button reports an origin error, change `Referrer-Policy` for
`app.ogc.eduos.vn` to `strict-origin-when-cross-origin`.

## 7. Verify (go-live checklist — every line, written down)

```bash
curl -s https://app.ogc.eduos.vn/v1/health                       # environment: production, signIn: {…your org…}
curl -s -o /dev/null -w '%{http_code}\n' https://app.ogc.eduos.vn/v1/dev/personas   # 401 or 404, never 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1/ -H 'Host: 34.87.8.23'     # 000 (444)
sudo -u postgres psql -d ogc -Atc "select count(*) from learner"      # = learners in the directory (≤ 15)
sudo -u postgres psql -d ogc -Atc "select count(*) from center where org_id::text like '00000000-0000-4000-8000-%'"  # 0
```
- [ ] **F1** — no STAGING banner; the login page shows only "Sign in with Google"; the owner signs
      in as admin (nav: IIOS, Access).
- [ ] **F2** — the counts above; no Nova/Lumen anywhere in the UI.
- [ ] **F3** — the parent signs in (second Google account) → **Consent** shows the counsel's text →
      "I agree" for the child; then the child signs in (or, if the child's account cannot use
      third-party sign-in, note it and continue through the parent).
- [ ] **F4** — done in §3/§4; the old env files exist only in `/root/cutover-$TS` (root 0700).
- [ ] **F5** — §8 restore drill passed.
- [ ] **F6** — bare-IP request gets no answer; certificate is valid for `app.ogc.eduos.vn`.
- [ ] Sign out → the same browser tab cannot call the API with the old grant.

## 8. F5 — backup + restore drill on the new data

```bash
( set -Eeuo pipefail; . /root/cutover.env
OGC_BACKUP_BUCKET=ogc-backups-pure-girder-515601-g9 /usr/local/sbin/ogc-backup
F=$(ls -t /var/backups/ogc/ogc-*.dump | head -1)
sudo -u postgres psql -q -c "create database restore_check_$TS owner $MIG_ROLE"
sudo -u postgres pg_restore --exit-on-error -d restore_check_$TS "$F"
for t in center class learner roster guardian_link staff_member; do
  a=$(sudo -u postgres psql -d ogc -Atc "select count(*) from $t"); b=$(sudo -u postgres psql -d restore_check_$TS -Atc "select count(*) from $t")
  echo "$t $a $b"; [ "$a" = "$b" ]; done
sudo -u postgres psql -q -c "drop database restore_check_$TS"
PGPASSWORD="$(. /etc/ogc/iios-kernel.secrets; printf '%s' "$PW_BOOTSTRAP")" /usr/lib/postgresql/16/bin/pg_dump \
  -h 127.0.0.1 -p 5433 -U bootstrap -Fc dak -f /var/backups/ogc/dak-$TS.dump && chmod 600 /var/backups/ogc/dak-$TS.dump )
```
The nightly script (#124) also dumps the kernel `dak` — it holds guardian links and consents — when
`/etc/ogc/iios-kernel.secrets` exists; check the first night's `/var/log/ogc-backup.log` lists a
`dak-<UTC>.dump`. A kernel **restore** is not yet rehearsed (roles are cluster-level, the guard limits
DDL): rehearse it on a throwaway cluster within the first pilot week.

## 9. Rollback (to staging, within the pilot window)

```bash
( set -Eeuo pipefail; . /root/cutover.env      # TS must be the cut-over's TS
systemctl stop ogc-api ogc-iios ogc-iios-pg
rm -f /etc/nginx/conf.d/00-ogc-default-deny.conf
sudo -u postgres psql -c "alter database ogc rename to ogc_pilot_failed_$TS" -c "alter database iios_mock rename to iios_mock_pilot_failed_$TS" \
  -c "alter database ogc_staging_$TS rename to ogc" -c "alter database iios_mock_staging_$TS rename to iios_mock"
mv /var/lib/ogc-iios/16/main /var/lib/ogc-iios/16/main.pilot-failed-$TS
mv /var/lib/ogc-iios/16/main.staging-$TS /var/lib/ogc-iios/16/main
cp -a /root/cutover-$TS/{api.env,iios-mock.env,migrate.env} /etc/ogc/
cp -a /root/cutover-$TS/iios-kernel.secrets.staging /etc/ogc/iios-kernel.secrets
# the role passwords were rotated in §3: put the staging ones back from the saved env files
for f in api.env:DATABASE_URL migrate.env:DATABASE_URL_MIGRATE iios-mock.env:IIOS_MOCK_DATABASE_URL; do
  python3 - "/etc/ogc/${f%%:*}" "${f##*:}" <<'PY' | sudo -u postgres psql -q -v ON_ERROR_STOP=1
import sys; from urllib.parse import urlsplit, unquote
u = urlsplit([l.split("=",1)[1].strip() for l in open(sys.argv[1]) if l.startswith(sys.argv[2]+"=")][0])
print("alter role \"%s\" password '%s';" % (u.username, unquote(u.password).replace("'", "''")))
PY
done
systemctl start ogc-iios-pg ogc-iios ogc-api && nginx -t && systemctl reload nginx )
```
Real data entered during the pilot stays in `ogc_pilot_failed_$TS` / `main.pilot-failed-$TS`; it
must be handled (kept or erased) under the pilot's data-protection terms, not left behind.

## 10. After go-live

- Record the cut-over (TS, org id, counts, checklist results) in the deploy log — no personal data.
- Keep the staging leftovers until the 8-week go/no-go review, then drop them (§9 note applies).
- Deploys continue with OGC-DEPLOY-002 v2; with no staging, rehearse risky changes with
  `OGC_VM2_NO_SERVICES=1` on a temp root first.
