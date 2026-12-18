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

# App-only runtime configuration must not change the Playwright worker's skip predicates.
# Preserve both configured projects, every test and retry. Only output handling changes.
status=0
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 CI=true \
  PLAYWRIGHT_BASE_URL="$origin" PLAYWRIGHT_WEB_SERVER_URL="$origin" \
  PLAYWRIGHT_SKIP_BUILD=1 PLAYWRIGHT_WEB_SERVER_COMMAND=false \
  PLAYWRIGHT_JSON_OUTPUT_NAME="$tmp/results.json" \
  npm run test:e2e -- --reporter=json --output="$tmp/test-results" \
    >"$tmp/test.log" 2>&1 || status=$?
node --input-type=module - "$tmp/results.json" "$status" <<'JS'
import { readFileSync } from 'node:fs';
let stats;
try {
  stats = JSON.parse(readFileSync(process.argv[2], 'utf8')).stats;
} catch {
  console.error('PREFLIGHT_STOP_NO_REPORT');
  process.exit(1);
}
const { expected: passed, unexpected: failed, flaky, skipped } = stats ?? {};
const counts = [passed, failed, flaky, skipped];
if (!counts.every(count => Number.isSafeInteger(count) && count >= 0)) {
  console.error('PREFLIGHT_STOP_INVALID_REPORT');
  process.exit(1);
}
const total = counts.reduce((sum, count) => sum + count, 0);
if (!Number.isSafeInteger(total) || total < 1) {
  console.error('PREFLIGHT_STOP_INVALID_REPORT');
  process.exit(1);
}
console.log('PREFLIGHT_RESULT ' + JSON.stringify({ total, passed, failed, flaky, skipped }));
if (passed + failed + flaky === 0) {
  console.error('PREFLIGHT_STOP_ZERO_EXECUTED');
  process.exit(1);
}
if (Number(process.argv[3]) !== 0 || failed !== 0) process.exit(1);
JS
