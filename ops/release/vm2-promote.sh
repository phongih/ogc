#!/usr/bin/env bash
# VM2 (app.ogc.eduos.vn) — Guard, place, atomically swap, restart, self-check.
# Owner-run on VM2 only: `sudo OGC_LIVE=1 setsid <snapshot>/ops/release/vm2-promote.sh …`.
# Claude never runs this against the real VM (AUTH-017).
#
#   GUARD (nothing live is touched if any fails): the snapshot carries .vm2-build-ok for its
#   own sha; web/api/iios-mock outputs exist; pending migrations are acknowledged with
#   --migrated; a live release exists (else wrong VM); the sha is not already live.
#   PLACE: copy to releases/<sha>.partial, then rename once — `current` never sees a
#   half-copied release.
#   SWAP: record .previous, temp symlink + rename(2) over `current`.
#   RESTART ogc-iios + ogc-api, `nginx -t` + reload; wait up to 30 s for active/active,
#   otherwise roll back to the previous release automatically and exit non-zero.
#   PRUNE (after a good promote; 31/12 the 40 GB disk filled with every release and build):
#   keep releases/current, the .previous one and the newest other one; delete older releases and
#   any .partial; delete the other build snapshots next to this one (…/work/<sha>, never this
#   one: the Mini App is built from it). A failed prune only warns.
#
# Usage: vm2-promote.sh <snapshot_dir> [--migrated]
# Env:   OGC_PLATFORM_ROOT (default /opt/ogc-platform)
#        OGC_LIVE=1             required when the root is the real VM2 root
#        OGC_VM2_NO_SERVICES=1  skip chown/systemctl/nginx (tests and rehearsals; refused on
#                               the real root)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

VM2_LIVE_ROOT="/opt/ogc-platform"
W="${1:-}"; FLAG="${2:-}"
[[ -n "$W" ]] || die "usage: vm2-promote.sh <snapshot_dir> [--migrated]"
[[ -z "$FLAG" || "$FLAG" == "--migrated" ]] || die "unknown option: $FLAG"
assert_safe_abs "$W"
[[ -f "$W/.release-sha" ]] || die "not a release snapshot (no .release-sha): $W"
SHA="$(cat "$W/.release-sha")"
assert_full_sha "$SHA"

ROOT="${OGC_PLATFORM_ROOT:-$VM2_LIVE_ROOT}"
assert_safe_abs "$ROOT"
NO_SVC="${OGC_VM2_NO_SERVICES:-0}"
if [[ "$(readlink -f "$ROOT" 2>/dev/null || printf '%s' "$ROOT")" == "$VM2_LIVE_ROOT" ]]; then
  [[ "${OGC_LIVE:-0}" == "1" ]] || die "refusing the live root $VM2_LIVE_ROOT without OGC_LIVE=1 (owner-approved step on VM2)"
  [[ "$NO_SVC" != "1" ]] || die "OGC_VM2_NO_SERVICES is for rehearsals; refused on the live root"
fi

# ── GUARD ──
[[ "$(cat "$W/.vm2-build-ok" 2>/dev/null)" == "$SHA" ]] || die "build not complete for $SHA (no .vm2-build-ok) — wait for VM2 BUILD DONE"
[[ -f "$W/apps/web/dist-platform/platform.html" ]] || die "missing apps/web/dist-platform/platform.html"
compgen -G "$W/apps/web/dist-platform/assets/*.js" >/dev/null || die "apps/web/dist-platform/assets has no .js"
[[ -f "$W/services/api/dist/main.mjs" ]] || die "missing services/api/dist/main.mjs"
[[ -f "$W/services/iios-mock/dist/main.mjs" ]] || die "missing services/iios-mock/dist/main.mjs"
if [[ -s "$W/.migrate-needed" && "$FLAG" != "--migrated" ]]; then
  cat "$W/.migrate-needed" >&2
  die "this release has API migrations — run migrate.mjs (OGC-DEPLOY-002 §2b), then re-run with --migrated"
fi
PREV_DIR="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
[[ -n "$PREV_DIR" && -d "$PREV_DIR" ]] || die "no live release at $ROOT/current — WRONG VM?"
[[ "$(basename "$PREV_DIR")" != "$SHA" ]] || die "already live: $SHA — nothing changed"

restart_all() {
  [[ "$NO_SVC" == "1" ]] && return 0
  systemctl restart ogc-iios ogc-api
  nginx -t
  systemctl reload nginx
}
swap_to() { # <abs release dir>
  local tmp="$ROOT/.ctmp.$$"
  rm -f "$tmp"
  ln -s "$1" "$tmp"
  mv -T "$tmp" "$ROOT/current"
}
log "ROLLBACK: ln -sfn $PREV_DIR $ROOT/.ctmp && mv -T $ROOT/.ctmp $ROOT/current && systemctl restart ogc-iios ogc-api && systemctl reload nginx"

# ── PLACE ──
REL="$ROOT/releases/$SHA"
rm -rf "$REL.partial"
cp -a "$W" "$REL.partial"
[[ "$NO_SVC" == "1" ]] || chown -R root:root "$REL.partial"
[[ -f "$REL.partial/apps/web/dist-platform/platform.html" ]] || die "copy incomplete: $REL.partial"
rm -rf "$REL"
mv -T "$REL.partial" "$REL"

# ── SWAP + RESTART ──
basename "$PREV_DIR" > "$ROOT/.previous"
swap_to "$REL"
log "current -> $REL (previous: $(basename "$PREV_DIR"))"
restart_all

# ── SELF-CHECK ──
if [[ "$NO_SVC" != "1" ]]; then
  ok=0
  for _ in $(seq 1 15); do
    if systemctl is-active --quiet ogc-iios && systemctl is-active --quiet ogc-api; then ok=1; break; fi
    sleep 2
  done
  if [[ $ok -ne 1 ]]; then
    log "services not active ($(systemctl is-active ogc-iios ogc-api | paste -sd/)) — AUTO-ROLLBACK to $(basename "$PREV_DIR")"
    journalctl -u ogc-api -u ogc-iios -n 40 --no-pager >&2 || true
    swap_to "$PREV_DIR"
    restart_all
    printf '=== VM2 PROMOTE ROLLED BACK %s ===\n' "$SHA" >&2
    exit 1
  fi
  log "services: $(systemctl is-active ogc-iios ogc-api | paste -sd/)"
fi
grep -rq "${SHA:0:7}" "$ROOT/current/apps/web/dist-platform/assets/" || log "WARNING: build id ${SHA:0:7} not found under current"

# ── PRUNE ──
prune() {
  local cur prev spare d b
  cur="$(basename "$(readlink -f "$ROOT/current")")"
  prev="$(cat "$ROOT/.previous" 2>/dev/null || true)"
  # the newest release that is neither current nor previous (one more rollback step)
  spare="$(cd "$ROOT/releases" && ls -1t 2>/dev/null | grep -E '^[0-9a-f]{40}$' | grep -vx -e "$cur" -e "${prev:-none}" | head -n 1 || true)"
  for d in "$ROOT"/releases/*; do
    [[ -e "$d" ]] || continue
    b="$(basename "$d")"
    [[ "$b" == "$cur" || "$b" == "$prev" || "$b" == "$spare" ]] && continue
    [[ "$b" =~ ^[0-9a-f]{40}(\.partial)?$ ]] || continue
    rm -rf -- "$d" && log "pruned release $b"
  done
  # build snapshots: only siblings named by a full sha, in a directory named work
  if [[ "$(basename "$(dirname "$W")")" == "work" ]]; then
    for d in "$(dirname "$W")"/*; do
      b="$(basename "$d")"
      [[ "$d" == "$W" || ! "$b" =~ ^[0-9a-f]{40}$ ]] && continue
      rm -rf -- "$d" && log "pruned build $b"
    done
  fi
}
prune || log "WARNING: prune failed (nothing live touched)"
log "disk: $(df -h "$ROOT" | tail -1 | awk '{print $4" free ("$5" used)"}')"
printf '=== VM2 PROMOTE DONE %s ===\n' "$SHA"
