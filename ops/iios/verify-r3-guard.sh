#!/usr/bin/env bash
# verify-r3-guard.sh — read-only checks that IIOS r3 sits correctly under the p02 guard
# after apply-r3-guard.sh (S2b). Makes no persistent changes (the one negative probe
# grants + rolls back inside a transaction). Connection: bootstrap libpq env + the
# org-login password from $OGC_IIOS_SECRETS.
#
# What this proves, and what it does NOT: it proves the GUARD admits r3 without weakening
# (AZG7 admits exactly the 8 ceremony functions, drift registry clean, full gate empty,
# guard still bites on an un-allowlisted grant, r2 fail-closed intact). It does NOT re-run
# the r3 ceremony logic itself (RF-1 dual-control / RF-2 SoD) — that was proven
# independently against the byte-for-byte p01c (PROVENANCE.md: 34/34 PASS), and S2b does
# not touch p01c; check 2 confirms the r3 function bodies are unaltered under the guard.
set -euo pipefail

SECRETS=${OGC_IIOS_SECRETS:?set OGC_IIOS_SECRETS}
# shellcheck disable=SC1090
. "$SECRETS"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
q() { "${PSQL[@]}" -d dak -tAc "$1"; }
fail=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; fail=1; }

# The eight r3 ceremony signatures, as a Postgres array literal (no fragile shell quoting).
r3_count() { "${PSQL[@]}" -d dak -tA <<'SQL'
SELECT count(*) FROM guard.exec_allow
 WHERE grantee='iios_app' AND fn = ANY (ARRAY[
   'authz.guardian_link_usable(uuid,uuid)',
   'authz.recovery_open(uuid,uuid,text)',
   'authz.recovery_approve(uuid)',
   'authz.recovery_apply(uuid)',
   'authz.recovery_abort(uuid,text)',
   'authz.onboard_propose(uuid,uuid,text,text)',
   'authz.onboard_approve(uuid)',
   'authz.onboard_apply(uuid)']);
SQL
}

# 1) r3 ceremony functions present (8)
n=$(q "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace
       where s.nspname='authz' and p.proname in
       ('guardian_link_usable','recovery_open','recovery_approve','recovery_apply',
        'recovery_abort','onboard_propose','onboard_approve','onboard_apply')")
[ "$n" = 8 ] && ok "r3 ceremony functions present (8)" || bad "r3 functions = $n (want 8)"

# 2) drift registry clean — r3 objects baselined; function bodies/owner/secdef unaltered
v=$(q "select coalesce(guard.violations(),'')")
[ -z "$v" ] && ok "guard.violations() clean (r3 baselined, bodies unaltered)" || bad "drift: $v"

# 3) full admission + onboarding gate empty under r3
a=$(q "select coalesce(string_agg(x,'; '),'') from guard.admission_violations() x")
[ -z "$a" ] && ok "admission gate empty under r3" || bad "admission: $a"
o=$(q "select coalesce(string_agg(x,'; '),'') from guard.onboarding_violations() x")
[ -z "$o" ] && ok "onboarding gate empty under r3" || bad "onboarding: $o"

# 4) AZG7 allowlist admits EXACTLY the 8 r3 functions to iios_app
m=$(r3_count)
[ "$m" = 8 ] && ok "AZG7 admits exactly the 8 r3 functions" || bad "r3 allowlist rows = $m (want 8)"

# 5) internal helper _person_of stays internal — no iios_app EXECUTE, not allowlisted
g=$(q "select has_function_privilege('iios_app','authz._person_of(uuid)','EXECUTE')")
al=$(q "select count(*) from guard.exec_allow where fn='authz._person_of(uuid)'")
{ [ "$g" = f ] && [ "$al" = 0 ]; } && ok "_person_of helper stays internal (least privilege)" \
  || bad "_person_of exposed: granted=$g allowlisted=$al"

# 6) guard still BITES — an un-allowlisted EXECUTE grant on a governed fn flags AZG7
#    (grant + check + rollback, all as bootstrap, in one transaction — nothing persists)
probe=$(q "begin;
           grant execute on function authz._person_of(uuid) to iios_app;
           select coalesce(string_agg(x,'; '),'') from guard.admission_violations() x where x like 'AZG7%';
           rollback;")
echo "$probe" | grep -q "AZG7 EXECUTE" \
  && ok "guard still bites: un-allowlisted EXECUTE grant flags AZG7" \
  || bad "guard did not flag un-allowlisted grant: '$probe'"

# 7) r2 fail-closed intact — non-bootstrap DDL still denied (p02b did not loosen the guard)
evil=$(PGUSER=iios_app_o_alpha PGPASSWORD="$PW_ALPHA" "${PSQL[@]}" -d dak -tAc \
       "create table public.r3_evil(x int)" 2>&1 || true)
echo "$evil" | grep -qiE "permission denied|iios guard" \
  && ok "non-bootstrap DDL still denied under r3" || bad "DDL not denied: $evil"

echo
[ "$fail" = 0 ] && echo "verify-r3-guard: ALL CHECKS PASS" \
  || { echo "verify-r3-guard: FAILURES PRESENT"; exit 1; }
