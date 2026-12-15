# OGC-DEPLOY-002 — VM2 Platform deploy runbook (`app.ogc.eduos.vn`)

**Target:** VM2, the kernel-backed Platform (not the retired VM1 demo `ogc.eduos.vn`).
Staging only: synthetic data, mock IIOS, no real learner data. **Owner-run; Claude never
deploys** (AUTH-017). No secrets in this document; `/etc/ogc/*.env` values are read on the
VM only.

v2 (2026-12-11): the build and the promote are scripts in `ops/release/` (`vm2-build.sh`,
`vm2-promote.sh`, `vm2-migrations-diff.sh`), tested in `ops/release/test/release.test.mjs`.
They exist only in SHAs that include this change; an older SHA can only be deployed with
the v1 Block A/B procedure (kept outside the repo).

## Site layout (surveyed 2026-12-11)
| | |
|---|---|
| SSH | `july@ogc` (deploy user). Another user/host (e.g. `eduos@`) = **wrong VM**. |
| Source | `/opt/ogc/src`, **fetch only** (its working tree is old; `git archive` reads by SHA). `origin` = `git@github-ogc:phongih/ogc.git`, alias in july's SSH config only → run `git` as july, never `sudo git`. |
| Releases | `/opt/ogc-platform/releases/<sha>/` (self-contained: tree + builds + `node_modules`), `current` → live, `.previous` = rollback target. Release dirs are never deleted. |
| Services | `ogc-api` (user `ogc-api`, `/etc/ogc/api.env`, `current/services/api`, :8788) · `ogc-iios` (user `ogc-iios`, `/etc/ogc/iios-mock.env`, `current/services/iios-mock`, :8790) |
| nginx | `root /opt/ogc-platform/current/apps/web/dist-platform`, `index platform.html`, `/v1/` → `127.0.0.1:8788` |
| Migrations | `services/api/migrations/NNNN_*.sql`; `migrate.mjs` reads `DATABASE_URL_MIGRATE` from `/etc/ogc/migrate.env`, one transaction per file, recorded with SHA-256 (re-run safe; refuses a changed or missing applied file). |
| Toolchain | node v22, pnpm 10.28.0 via corepack (root `packageManager`) |

## Before
- [ ] SHA is 40-hex, on `main`, CI green. (A `verify` failure only on a date-ish demo-adapter assertion: suspect a time-of-day flake first, cf. #112.)
- [ ] Nobody is demoing on `app.ogc.eduos.vn` (between swap and restart the new frontend talks to the old services for a few seconds).

## 1 — Snapshot + build (as july; nothing live changes)
```bash
SHA=<40-hex> ; W=~/ogc-stage/work/$SHA
echo "live: $(basename "$(readlink -f /opt/ogc-platform/current)")"   # must be a real SHA, else WRONG VM
git -C /opt/ogc/src fetch origin main
git -C /opt/ogc/src merge-base --is-ancestor "$SHA" origin/main && echo "on main"
rm -rf "$W"; mkdir -p "$(dirname "$W")"
/opt/ogc/src/ops/release/release-checkout.sh /opt/ogc/src "$SHA" "$W"   # creates $W; never pre-mkdir it
rm -f /tmp/ogc-vm2-build.log
setsid "$W/ops/release/vm2-build.sh" "$W" > /tmp/ogc-vm2-build.log 2>&1 < /dev/null &
```
SSH drops on long foreground commands, hence `setsid`. Done = `=== VM2 BUILD DONE <sha> ===`
in the log and `$W/.vm2-build-ok`. Failure = `VM2 BUILD FAILED` / `[release][ERROR]` and
`$W/.vm2-build-failed`; fix and re-run step 1. If the log shows **MIGRATE NEEDED**, do 1b.

### 1b — Migrations (only when step 1 printed MIGRATE NEEDED)
- `A` lines are new migrations. `M`/`D` lines mean an applied migration was changed/removed:
  `migrate.mjs` will refuse — **stop** and review the PR.
- Confirm the new migrations are additive (old code keeps working), then:
```bash
sudo bash -c 'set -a; . /etc/ogc/migrate.env; set +a; cd "$0/services/api" && node dist/migrate.mjs' "$W"
# expect: migrate: applied N (<exactly the A files>), already M
```
Then promote with `--migrated` (step 2).

## 2 — Wait for the build, then promote (one paste)
```bash
SHA=<same> ; W=~/ogc-stage/work/$SHA
# A new shell has no SHA: then "" = "" would be true and promote would run with an empty path.
[ ${#SHA} -eq 40 ] && [ -d "$W" ] || { echo "SHA/W not set — set them first"; false; } &&
for i in $(seq 1 90); do
  [ -e "$W/.vm2-build-ok" ] || [ -e "$W/.vm2-build-failed" ] || grep -q '\[release\]\[ERROR\]' /tmp/ogc-vm2-build.log && break
  sleep 5
done
if [ ${#SHA} -eq 40 ] && [ "$(cat "$W/.vm2-build-ok" 2>/dev/null)" = "$SHA" ]; then
  sudo env OGC_LIVE=1 setsid "$W/ops/release/vm2-promote.sh" "$W" > /tmp/ogc-vm2-promote.log 2>&1 < /dev/null &
  sleep 45; cat /tmp/ogc-vm2-promote.log
else
  echo "build not done — NOT promoting"; tail -20 /tmp/ogc-vm2-build.log
fi
```
(With migrations: `"$W/ops/release/vm2-promote.sh" "$W" --migrated`.)

`vm2-promote.sh` refuses before touching anything live when: the build marker is missing or
for another SHA, an output is missing, migrations are pending without `--migrated`, there is
no live release (wrong VM), or the SHA is already live. It copies to `releases/<sha>.partial`
and renames once, swaps `current` atomically, restarts `ogc-iios ogc-api`, `nginx -t` + reload,
and waits 30 s for active/active — otherwise it **rolls back automatically** and prints
`VM2 PROMOTE ROLLED BACK`. Success = `=== VM2 PROMOTE DONE <sha> ===`.
If SSH drops during the wait loop, re-run step 2: the already-live guard makes it safe.

## 3 — Verify
- `systemctl is-active ogc-iios ogc-api` = active/active.
- Footer build id = `<sha7>`; `grep -rl <sha7> /opt/ogc-platform/current/apps/web/dist-platform/assets/`.
- Kernel resolve: dev-login `iios-principal-learner-1` @ NOVA `…0001` with `Bearer $IIOS_MOCK_CLIENT_SECRET` → `/v1/grants/resolve` → `state: valid, role: learner`.
- Sign in **Olivia (Org Admin)** → nav shows **IIOS** → `/iios` shows the membership directory (Seed / Kernel) + issuance; staging banner reads "mock sign-in".
- Add a row to the deploy log with `stat -c %z /opt/ogc-platform/releases/<sha>` (placement time).

## Rollback (seconds)
Use the `ROLLBACK:` line printed by step 2, or for any `<PREV_SHA>` under `releases/`:
```bash
sudo bash -c 'ln -sfn /opt/ogc-platform/releases/<PREV_SHA> /opt/ogc-platform/.ctmp && \
  mv -T /opt/ogc-platform/.ctmp /opt/ogc-platform/current && \
  systemctl restart ogc-iios ogc-api && systemctl reload nginx'
```
After a release that ran migrations, rolling the code back is fine only if they were
additive; there is no down-migration.

## IIOS observability (since f88c0fc)
`/iios` (admin) and `GET /v1/iios/status` show two axes: the **membership directory**
(`kernel` | `seed` | `unknown`, asked of IIOS at `GET /v1/status`, driven by
`OGC_IIOS_KERNEL_*` in `iios-mock.env`) and **grant issuance** (dev persona login until A2b).
`IIOS_BACKEND` in `api.env` is a display label only. VM2 (2026-12-11): directory = kernel
(NOVA + LUMEN), `IIOS_BACKEND=kernel`, dev-login on.

## Deploy log (time = `ctime` of the release dir, +07)
| # | Live SHA | Placed | Contents | `.previous` |
|---|---|---|---|---|
| 1 | `5698ade` | 2026-12-04 09:11 | S2b (#104) + UI Layer-1a (#105) | `898fb45` |
| 2 | `c4b418c` | 2026-12-04 09:34 (re-run after rollback) | UI Layer-1b (#106) | `5698ade` |
| 3 | `d1fe54c` | 2026-12-04 10:48 | L2-1 (#107) Learner Home | `c4b418c` |
| 4 | `f88c0fc` | 2026-12-09 07:36 | L2-2 (#108) mastery confidence | `d1fe54c` |
| 5 | `e16ede7` | 2026-12-11 15:52 | IIOS-A1 (#109) IIOS Console v0 | `f88c0fc` |
| 6 | `5534746` | 2026-12-11 16:28 | IIOS-A2a (#110) truthful directory | `e16ede7` |
| 7 | `7e7262f` | 2026-12-11 18:48 | A2a.1 (#111) + CI-STAB (#112) | `5534746` |

The v1 log had the 2026-12-04 times ~7 h late (15:53 / 16:37 / 17:xx); corrected from `ctime`.

## Lessons
1. Promoting a half-built release takes the app down (2026-12-04, `c4b418c`; rolled back to
   `5698ade` in seconds). Promote now only accepts the build's own completion marker.
2. A failed step must not print DONE: the build is `set -euo pipefail` and leaves a FAILED
   marker; the marker carries the SHA, so an old log or old build cannot unlock a new promote.
3. Never let `current` point at a partial copy: copy to `.partial`, then rename.
4. Empty `current` = wrong VM (2026-12-09 on an `eduos@` host). Both scripts refuse.
5. Migrations were a note, not a step. They are now detected from the trees and block the
   promote until acknowledged.

Held gates (G2-C, 33.S, D-14, 009B) remain HELD; p02b r3 guard amendment still PENDING 33.S
(OGC-IIOS-KERNEL-002).
