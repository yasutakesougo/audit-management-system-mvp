#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${BROWSER_CI_PROFILE:-}" == preflight && -f "${BROWSER_CI_REFERENCE:?}" ]]
[[ "${VITE_SP_RESOURCE:-}" == https://perf.invalid && "${VITE_FORCE_SHAREPOINT:-}" == 0 ]]
tmp="$(mktemp -d)"
pid=''
trap 'if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf -- "$tmp"' EXIT

origin=http://127.0.0.1:5173
npm run build -- --config vite.ci-loopback.config.ts >"$tmp/build.log" 2>&1 || {
  echo 'PREFLIGHT_STOP_BUILD' >&2; exit 1;
}
node scripts/ci/browser-runtime-ci.mjs dist dist >"$tmp/dist.log" 2>&1 || {
  echo 'PREFLIGHT_STOP_DIST' >&2; exit 1;
}
node_modules/.bin/vite preview --config vite.ci-loopback.config.ts \
  --host 127.0.0.1 --port 5173 --strictPort >"$tmp/preview.log" 2>&1 & pid=$!
node_modules/.bin/wait-on "$origin" --timeout 60000 >"$tmp/wait.log" 2>&1 || {
  echo 'PREFLIGHT_STOP_PREVIEW' >&2; exit 1;
}
node scripts/ci/browser-runtime-ci.mjs served "$origin" >"$tmp/served.log" 2>&1 || {
  echo 'PREFLIGHT_STOP_SERVED' >&2; exit 1;
}
echo 'PREFLIGHT_DIST_SERVED_PASS'

# Same isolated build, served checks, test environment, projects, and retries.
ld=".preflight-harness/scripts/preflight-inventory.mjs"
pw() {
  local output="$1"; shift
  env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 CI=true \
    PLAYWRIGHT_BASE_URL="$origin" PLAYWRIGHT_WEB_SERVER_URL="$origin" \
    PLAYWRIGHT_SKIP_BUILD=1 PLAYWRIGHT_WEB_SERVER_COMMAND=false \
    PLAYWRIGHT_JSON_OUTPUT_NAME="$output" \
    npm run test:e2e -- --reporter=json --output="$tmp/test-results" "$@" \
      >"$tmp/test.log" 2>&1
}
collect() {
  local output="$1"; shift
  pw "$output" --list "$@" || { echo PREFLIGHT_STOP_LIST; exit 1; }
}
if [[ -z "${PREFLIGHT_SHARD:-}" ]]; then
  collect "$tmp/full.json"
  for i in {1..8}; do collect "$tmp/$i.json" --shard="$i/8"; done
  node "$ld" union "$tmp/full.json" "$tmp/"{1,2,3,4,5,6,7,8}.json
else
  [[ "$PREFLIGHT_SHARD" =~ ^[1-8]/8$ ]] || { echo PREFLIGHT_STOP_SHARD; exit 1; }
  collect "$tmp/selected.json" --shard="$PREFLIGHT_SHARD"
  status=0
  pw "$tmp/results.json" --shard="$PREFLIGHT_SHARD" || status=$?
  node "$ld" result "$tmp/selected.json" "$tmp/results.json" "$status"
fi
