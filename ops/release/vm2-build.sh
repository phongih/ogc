#!/usr/bin/env bash
# VM2 (app.ogc.eduos.vn) — Build + verify a release snapshot. Touches NOTHING live.
# Run as the deploy user (july) on VM2, detached (`setsid … &`), from the snapshot itself
# so the toolkit version matches the release (see OGC-DEPLOY-002 in docs/ops/).
#
#   1. Refuse a host with no live platform (wrong VM) and a snapshot without .release-sha.
#   2. pnpm install (frozen) + build web (platform), iios-mock, api.
#   3. check-bundle (platform) must be clean; the build id (sha7) must be in the bundle.
#   4. Diff API migrations against the live release -> <snapshot>/.migrate-needed.
#   5. Mark the snapshot: <snapshot>/.vm2-build-ok (contains the sha) — the ONLY signal
#      vm2-promote.sh accepts. Any failure leaves <snapshot>/.vm2-build-failed instead.
#
# Usage: vm2-build.sh <snapshot_dir>      (snapshot made by release-checkout.sh)
# Env:   OGC_PLATFORM_ROOT (default /opt/ogc-platform) — where the live `current` is.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

W="${1:-}"
[[ -n "$W" ]] || die "usage: vm2-build.sh <snapshot_dir>"
assert_safe_abs "$W"
[[ -f "$W/.release-sha" ]] || die "not a release snapshot (no .release-sha): $W"
SHA="$(cat "$W/.release-sha")"
assert_full_sha "$SHA"
ROOT="${OGC_PLATFORM_ROOT:-/opt/ogc-platform}"
assert_safe_abs "$ROOT"
LIVE_DIR="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
[[ -n "$LIVE_DIR" && -d "$LIVE_DIR" ]] || die "no live release at $ROOT/current — WRONG VM? reconnect to VM2 as july"
log "live: $(basename "$LIVE_DIR")"
log "building: $SHA"

rm -f "$W/.vm2-build-ok" "$W/.vm2-build-failed" "$W/.migrate-needed"
finish() {
  local code=$?
  if [[ $code -ne 0 ]]; then
    printf '%s\n' "$SHA" > "$W/.vm2-build-failed" 2>/dev/null || true
    printf '=== VM2 BUILD FAILED %s (exit %s) ===\n' "$SHA" "$code" >&2
  fi
}
trap finish EXIT

cd "$W"
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @ogc/web       build:platform   # apps/web/dist-platform
corepack pnpm --filter @ogc/iios-mock build            # services/iios-mock/dist/main.mjs
corepack pnpm --filter @ogc/api       build            # services/api/dist/{main,migrate,seed}.mjs
node "$W/ops/release/check-bundle.mjs" platform "$W/apps/web/dist-platform"   # exit 1 = forbidden marker
grep -rq "${SHA:0:7}" "$W/apps/web/dist-platform/assets/" || die "build id ${SHA:0:7} not found in the bundle"

mig="$("$HERE/vm2-migrations-diff.sh" "$LIVE_DIR" "$W")"
if [[ -n "$mig" ]]; then
  printf '%s\n' "$mig" > "$W/.migrate-needed"
  log "MIGRATE NEEDED (run migrate.mjs, then promote with --migrated):"
  printf '%s\n' "$mig" >&2
  if grep -qv '^A ' <<<"$mig"; then
    log "WARNING: an applied migration was changed or removed — migrate.mjs will refuse; review the PR before deploying"
  fi
fi

printf '%s\n' "$SHA" > "$W/.vm2-build-ok"
printf '=== VM2 BUILD DONE %s ===\n' "$SHA"
