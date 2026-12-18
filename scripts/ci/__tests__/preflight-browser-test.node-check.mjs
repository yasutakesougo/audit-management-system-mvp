import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('../preflight-browser-test.sh', import.meta.url));
function run({ report = 'valid', status = 0, buildStatus = 0, servedStatus = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'preflight-contract-'));
  try {
    const put = (path, contents, executable = false) => {
      const full = join(root, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, contents);
      if (executable) chmodSync(full, 0o700);
    };
    const shell = '#!/bin/bash\nset -eu\n';
    put('ref.json', '{}\n');
    put('scripts/ci/browser-runtime-ci.mjs', 'if (process.argv[2] === "served") process.exit(' + servedStatus + ');\n');
    put('node_modules/.bin/vite', shell + 'echo SYNTHETIC_PRIVATE_PREVIEW\nexec sleep 30\n', true);
    put('node_modules/.bin/wait-on', shell + 'echo SYNTHETIC_PRIVATE_WAIT\n', true);
    put('bin/npm', shell +
      'echo SYNTHETIC_PRIVATE_PROCESS_OUTPUT\n' +
      'if [[ "$2" == build ]]; then exit ' + buildStatus + '; fi\n' +
      '[[ $# == 5 && "$1" == run && "$2" == test:e2e && "$3" == -- && "$4" == --reporter=json && "$5" == --output=* ]]\n' +
      '[[ "$CI" == true && "$PLAYWRIGHT_BASE_URL" == http://127.0.0.1:5173 && ! -v VITE_SKIP_SHAREPOINT && ! -v FAKE_SECRET ]]\n' +
      'case ' + report + ' in\n' +
      ' valid) printf \'%s\\n\' \'{"stats":{"expected":2,"unexpected":0,"flaky":1,"skipped":3},"private":"SYNTHETIC_PRIVATE_REPORT"}\' >"$PLAYWRIGHT_JSON_OUTPUT_NAME";;\n' +
      ' failed) printf \'%s\\n\' \'{"stats":{"expected":2,"unexpected":1,"flaky":0,"skipped":0}}\' >"$PLAYWRIGHT_JSON_OUTPUT_NAME";;\n' +
      ' invalid) printf \'%s\\n\' \'{"stats":{"expected":"2","unexpected":0,"flaky":0,"skipped":0}}\' >"$PLAYWRIGHT_JSON_OUTPUT_NAME";;\n' +
      ' skipped) printf \'%s\\n\' \'{"stats":{"expected":0,"unexpected":0,"flaky":0,"skipped":3}}\' >"$PLAYWRIGHT_JSON_OUTPUT_NAME" ;;\n' +
      ' missing) :;;\n' +
      'esac\nexit ' + status + '\n', true);
    const path = join(root, 'bin') + ':' + dirname(process.execPath) + ':/usr/bin:/bin';
    const child = spawnSync('bash', [launcher], {
      cwd: root, encoding: 'utf8',
      env: {
        PATH: path, HOME: root, TMPDIR: root, BROWSER_CI_PROFILE: 'preflight',
        BROWSER_CI_REFERENCE: join(root, 'ref.json'), VITE_SP_RESOURCE: 'https://perf.invalid',
        VITE_FORCE_SHAREPOINT: '0', VITE_SKIP_SHAREPOINT: '1', FAKE_SECRET: 'SYNTHETIC_PRIVATE_ENV',
      },
    });
    assert.ifError(child.error);
    assert.doesNotMatch(child.stdout + child.stderr, /SYNTHETIC_PRIVATE/);
    return child;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('Playwright receives unfiltered selection and only scalar results reach the job log', () => {
  const r = run();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^PREFLIGHT_DIST_SERVED_PASS\nPREFLIGHT_RESULT {"total":6,"passed":2,"failed":0,"flaky":1,"skipped":3}\n$/);
});
test('Playwright nonzero status or unexpected test fails even with a report', () => {
  assert.notEqual(run({ status: 1 }).status, 0);
  const r = run({ report: 'failed' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /"failed":1/);
});
test('Missing or invalid fresh report fails without dumping contents', () => {
  for (const [report, stop] of [['missing', 'NO_REPORT'], ['invalid', 'INVALID_REPORT'], ['skipped', 'ZERO_EXECUTED']]) {
    const r = run({ report });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp('PREFLIGHT_STOP_' + stop));
  }
});
test('Build and served safety failures stop before E2E', () => {
  for (const [failure, stop] of [[{buildStatus: 1}, 'BUILD'], [{servedStatus: 1}, 'SERVED']]) {
    const r = run(failure);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp('PREFLIGHT_STOP_' + stop));
    assert.doesNotMatch(r.stdout, /PREFLIGHT_RESULT/);
  }
});
