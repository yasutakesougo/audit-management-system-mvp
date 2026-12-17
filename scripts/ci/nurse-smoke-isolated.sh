#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BROWSER_CI_REFERENCE:?}"
export VITE_FEATURE_NURSE_UI=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:5173 PLAYWRIGHT_WEB_SERVER_URL=http://127.0.0.1:5173 PLAYWRIGHT_WEB_SERVER_COMMAND=false PLAYWRIGHT_SKIP_BUILD=1 PW_REUSE_SERVER=1
tmp="$(mktemp -d)"
pid=''
trap 'if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
npm run build -- --config vite.ci-loopback.config.ts >"$tmp/build.log" 2>&1 || { echo 'Nurse build failed' >&2; exit 1; }
node scripts/ci/browser-runtime-ci.mjs dist dist
node_modules/.bin/vite preview --config vite.ci-loopback.config.ts --host 127.0.0.1 --port 5173 --strictPort >"$tmp/preview.log" 2>&1 & pid=$!
node_modules/.bin/wait-on http://127.0.0.1:5173 --timeout 60000
node scripts/ci/browser-runtime-ci.mjs served http://127.0.0.1:5173
echo 'NURSE_DIST_SERVED_PASS'
status=0
node_modules/.bin/playwright test tests/e2e/nurse.{roster-handshake,query-normalization,sync-status}.spec.ts --reporter=json --output="$tmp/test-results" >"$tmp/results.json" 2>"$tmp/test.log" || status=$?
node --input-type=module - "$tmp/results.json" "$status" <<'JS'
import { readFileSync } from 'node:fs';
const report=JSON.parse(readFileSync(process.argv[2],'utf8'));
const stats=report.stats;
const specTests=s=>[...(s.specs??[]).flatMap(spec=>spec.tests??[]),...(s.suites??[]).flatMap(specTests)];
const tests=(report.suites??[]).flatMap(specTests);
const passed=tests.filter(t=>t.expectedStatus==='passed'&&t.results?.at(-1)?.status==='passed').length;
const { unexpected:failed, skipped, flaky }=stats??{};
if (![passed,failed,skipped,flaky].every(x=>Number.isSafeInteger(x)&&x>=0)) process.exit(1);
console.log('NURSE_RESULT '+JSON.stringify({passed,failed,skipped,flaky}));
if (!passed) console.log('NURSE_ZERO_EXECUTED: no nursing functionality coverage.');
if (Number(process.argv[3])||failed||flaky||tests.length!==4||(!passed&&process.env.NURSE_REQUIRE_EXECUTED==='1')) process.exit(1);
JS
