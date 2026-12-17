#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BROWSER_CI_REFERENCE:?}"
[[ -f "$BROWSER_CI_REFERENCE" && "${VITE_SP_RESOURCE:-}" == https://perf.invalid && "${VITE_FORCE_SHAREPOINT:-}" == 0 ]]
scratch="$(mktemp -d)"
preview=
cleanup() {
  if [[ -n "$preview" ]]; then kill "$preview" 2>/dev/null || true; wait "$preview" 2>/dev/null || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
mkdir -p test-results
summary=test-results/kiosk-ci-summary.json
printf '{"status":"STOP","stage":"build"}\n' >"$summary"
if ! npm run build -- --config vite.ci-loopback.config.ts >"$scratch/build.log" 2>&1; then
  echo 'Isolated Kiosk build failed.' >&2
  exit 1
fi
node scripts/ci/browser-runtime-ci.mjs dist dist
printf '{"status":"STOP","stage":"served-runtime"}\n' >"$summary"
./node_modules/.bin/vite preview --config vite.ci-loopback.config.ts --host 127.0.0.1 --port 5173 --strictPort >"$scratch/preview.log" 2>&1 &
preview=$!
for _ in {1..40}; do
  kill -0 "$preview"
  if curl -fsS --max-time 2 http://127.0.0.1:5173/ -o /dev/null 2>/dev/null; then break; fi
  sleep .5
done
node scripts/ci/browser-runtime-ci.mjs served http://127.0.0.1:5173
printf '{"status":"STOP","stage":"playwright"}\n' >"$summary"
export PLAYWRIGHT_BASE_URL=http://127.0.0.1:5173
export PLAYWRIGHT_WEB_SERVER_URL="$PLAYWRIGHT_BASE_URL"
export PLAYWRIGHT_SKIP_BUILD=1 PW_REUSE_SERVER=1 PLAYWRIGHT_WEB_SERVER_COMMAND=false
export PLAYWRIGHT_JSON_OUTPUT_FILE="$scratch/playwright.json"
rc=0
npm run -s test:e2e -- \
  tests/e2e/kiosk-home-smoke.spec.ts \
  tests/e2e/kiosk-user-selection.spec.ts \
  tests/e2e/kiosk-procedure-list.spec.ts \
  tests/e2e/kiosk-procedure-detail.spec.ts \
  --project=chromium --workers=1 --reporter=json >"$scratch/test.log" 2>&1 || rc=$?
node --input-type=module - "$PLAYWRIGHT_JSON_OUTPUT_FILE" "$summary" "$rc" <<'NODE'
import { basename } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
const [report, summary, exitCode] = process.argv.slice(2);
const required = new Set(['kiosk-home-smoke.spec.ts', 'kiosk-user-selection.spec.ts',
  'kiosk-procedure-list.spec.ts', 'kiosk-procedure-detail.spec.ts']);
let stats = {};
let covered = 0;
try {
  const result = JSON.parse(readFileSync(report, 'utf8'));
  for (const { file, specs, suites } of result.suites ?? []) {
    const hasCases = (items) => items.some((item) => item.specs?.length || hasCases(item.suites ?? []));
    if (file && (specs?.length || hasCases(suites ?? []))) required.delete(basename(file));
  }
  covered = 4 - required.size;
  for (const k of ['expected', 'unexpected', 'flaky', 'skipped']) {
    if (!Number.isSafeInteger(result.stats?.[k]) || result.stats[k] < 0) throw new Error('invalid count');
    stats[k] = result.stats[k];
  }
} catch {
  stats = {};
}
const complete = exitCode === '0' && covered === 4 && stats.expected > 0 &&
  stats.unexpected === 0 && stats.skipped === 0 && stats.flaky === 0;
writeFileSync(summary, JSON.stringify({ status: complete ? 'PASS' : 'STOP', stage: 'playwright', coveredFiles: covered, ...stats }) + '\n');
console.log('KIOSK_RESULT '+JSON.stringify({ coveredFiles: covered, ...stats }));
if (!complete) {
  console.error('Kiosk Playwright coverage or results did not pass; see sanitized summary.');
  process.exit(1);
}
console.log('Loopback-only Kiosk gate complete: all four files exercised.');
NODE
