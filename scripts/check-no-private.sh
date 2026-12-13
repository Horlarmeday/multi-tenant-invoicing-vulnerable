#!/usr/bin/env bash
set -euo pipefail

denylist="${LEAK_DENYLIST_FILE:-$HOME/.config/public-repos/leak-denylist.txt}"
if [[ ! -s "$denylist" ]]; then
  printf 'Leak gate: denylist %s is missing or empty. Set LEAK_DENYLIST_FILE.\n' "$denylist" >&2
  exit 2
fi

patterns="$(mktemp)"
trap 'rm -f "$patterns"' EXIT
grep -v -e '^[[:space:]]*$' -e '^#' "$denylist" > "$patterns"

status=0
if git grep -I -n -i -F -f "$patterns" -- . ':!pnpm-lock.yaml'; then
  printf '\nLeak gate: denylisted term found in tracked files.\n' >&2
  status=1
fi
if git rev-parse --verify -q HEAD > /dev/null; then
  if git log --all -p --format='%H %an %ae %s' | grep -n -i -F -f "$patterns"; then
    printf '\nLeak gate: denylisted term found in git history.\n' >&2
    status=1
  fi
fi

run_gitleaks() {
  if command -v gitleaks > /dev/null; then
    gitleaks "$@"
  elif command -v docker > /dev/null; then
    docker run --rm -v "$PWD:/repo" -w /repo zricethezav/gitleaks:latest "$@"
  else
    printf 'Leak gate: gitleaks unavailable (install it or Docker).\n' >&2
    return 2
  fi
}

run_gitleaks git --staged --config scripts/gitleaks.toml --redact --no-banner . || status=1
if git rev-parse --verify -q HEAD > /dev/null; then
  run_gitleaks git --config scripts/gitleaks.toml --redact --no-banner . || status=1
fi

[[ $status -eq 0 ]] && printf 'Leak gate: clean.\n'
exit "$status"
