#!/usr/bin/env bash
set -euo pipefail
: "${BROWSER_CI_REFERENCE:?}"
# This CSP check intentionally runs in non-E2E mode (its original spec skips E2E=1).
export VITE_E2E=0
export CSP_REDACT_REPORTS=1
export CSP_PREVIEW_ORIGIN=http://127.0.0.1:4174
export CSP_COLLECTOR_ORIGIN=http://127.0.0.1:8787
export PLAYWRIGHT_BASE_URL="$CSP_PREVIEW_ORIGIN"
export PLAYWRIGHT_WEB_SERVER_URL="$CSP_PREVIEW_ORIGIN"
export PW_REUSE_SERVER=1
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
node --input-type=module - <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
const path = 'public/env.runtime.json';
const config = JSON.parse(readFileSync(path, 'utf8'));
if (config.VITE_SP_RESOURCE !== 'https://perf.invalid' || config.VITE_FORCE_SHAREPOINT !== '0') process.exit(1);
config.VITE_E2E = '0';
writeFileSync(path, JSON.stringify(config) + '\n');
NODE
if ! npm run build >"$scratch/build.log" 2>&1; then
  echo 'Isolated CSP build failed.' >&2
  exit 1
fi
node scripts/ci/browser-runtime-ci.mjs dist dist
cmp public/env.runtime.json dist/env.runtime.json
export PLAYWRIGHT_JSON_OUTPUT_FILE="$scratch/playwright.json"
if ! npm run test:csp -- --project=chromium --reporter=json >"$scratch/test.log" 2>&1; then
  echo 'CSP guard execution failed.' >&2
  exit 1
fi
node --input-type=module - "$PLAYWRIGHT_JSON_OUTPUT_FILE" <<'NODE'
import { readFileSync } from 'node:fs';
const { stats } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (stats?.expected !== 1 || stats.skipped !== 0 || stats.flaky !== 0 || stats.unexpected !== 0) {
  console.error('CSP guard did not run and pass exactly once.');
  process.exit(1);
}
console.log('CSP guard: one passed, zero skipped.');
NODE
