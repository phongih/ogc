#!/usr/bin/env bash
# VM2 — Compare the API migrations of the live release with those of a new snapshot.
# Prints one line per difference, nothing when they match:
#   A <file>   new migration (needs `migrate.mjs` before the swap)
#   M <file>   an existing migration whose bytes changed (migrate.mjs refuses this — stop)
#   D <file>   a migration that the new snapshot no longer has (migrate.mjs refuses this — stop)
# Compares the deployed trees themselves (sha256 per file), not git history, so it also
# works when the live SHA is missing from the source repo.
#
# Usage: vm2-migrations-diff.sh <live_dir> <new_dir>
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

live="${1:-}"; new="${2:-}"
[[ -n "$live" && -n "$new" ]] || die "usage: vm2-migrations-diff.sh <live_dir> <new_dir>"
assert_safe_abs "$live"
assert_safe_abs "$new"
[[ -d "$live" ]] || die "live dir not found: $live"
[[ -d "$new" ]] || die "new dir not found: $new"

MIG="services/api/migrations"
list() { # <dir> -> "name sha256" lines, sorted by name; empty if the dir has no migrations
  local d="$1/$MIG"
  [[ -d "$d" ]] || return 0
  (cd "$d" && find . -maxdepth 1 -type f -name '*.sql' -printf '%f\n' | LC_ALL=C sort |
    while IFS= read -r f; do printf '%s %s\n' "$f" "$(sha256sum -- "$f" | cut -d' ' -f1)"; done)
}

declare -A old_sum=()
while read -r f s; do [[ -n "$f" ]] && old_sum["$f"]="$s"; done < <(list "$live")
declare -A seen=()
while read -r f s; do
  [[ -n "$f" ]] || continue
  seen["$f"]=1
  if [[ -z "${old_sum[$f]:-}" ]]; then printf 'A %s\n' "$f"
  elif [[ "${old_sum[$f]}" != "$s" ]]; then printf 'M %s\n' "$f"
  fi
done < <(list "$new")
for f in $(printf '%s\n' "${!old_sum[@]}" | LC_ALL=C sort); do
  [[ -n "${seen[$f]:-}" ]] || printf 'D %s\n' "$f"
done
