#!/usr/bin/env bash
set -euo pipefail
umask 077

prefetch=0
if [[ "${1:-}" == "--prefetch" ]]; then prefetch=1; shift; fi
[[ $# == 1 && -f "$1" ]]
log=$(mktemp)
trap 'rm -f -- "$log"' EXIT

status=0
env -u GITHUB_OUTPUT -u GITHUB_STEP_SUMMARY -u GITHUB_ENV -u GITHUB_PATH \
  -u GH_TOKEN -u GITHUB_TOKEN \
  bash scripts/ci/browser-step-isolated.sh run "$1" >"$log" 2>&1 || status=$?
if (( prefetch )); then
  # Do not print raw browser logs, paths, or assertion messages.
  grep -E '^FAST_PREFETCH_OFFLINE_PHASE (fixture-open|offline-negative|offline-online-positive|unknown)$|^FAST_PREFETCH_OFFLINE_SIGNAL (module-http-504|module-http-error|span-absent|span-pending|span-complete|span-other)$|^FAST_PREFETCH_(STAGE_SERVER_TIMEOUT|STAGE_SERVED_FAILED|REPORT_INVALID)$|^FAST_PREFETCH_CASES \{"shell":"(passed|failed|timedOut|skipped|interrupted|unknown)","offline":"(passed|failed|timedOut|skipped|interrupted|unknown)","viewport":"(passed|failed|timedOut|skipped|interrupted|unknown)"\}$' "$log" | tail -n 10 || true
fi
if (( status != 0 )); then
  printf 'ISOLATED_BROWSER_STEP_FAILED exit=%d\n' "$status" >&2
  exit "$status"
fi
echo 'ISOLATED_BROWSER_STEP_PASS'
