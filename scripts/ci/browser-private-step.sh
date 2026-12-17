#!/usr/bin/env bash
set -euo pipefail
umask 077

[[ $# == 1 && -f "$1" ]]
log=$(mktemp)
trap 'rm -f -- "$log"' EXIT

status=0
env -u GITHUB_OUTPUT -u GITHUB_STEP_SUMMARY -u GITHUB_ENV -u GITHUB_PATH \
  -u GH_TOKEN -u GITHUB_TOKEN \
  bash scripts/ci/browser-step-isolated.sh run "$1" >"$log" 2>&1 || status=$?
if (( status != 0 )); then
  printf 'ISOLATED_BROWSER_STEP_FAILED exit=%d\n' "$status" >&2
  exit "$status"
fi
echo 'ISOLATED_BROWSER_STEP_PASS'
