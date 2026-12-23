import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
import { summarizePrefetchCases, summarizePrefetchPhases, validatePrefetchResults } from './check-prefetch-results.mjs';

test('reports only fixed case IDs and enum outcomes, never error text or arbitrary paths', () => {
  const result = (status) => ({ expectedStatus: 'passed', status: 'unexpected', results: [{ status, error: { message: 'PRIVATE URL and token' }, attachments: [{ name: 'PRIVATE TRACE' }] }] });
  const report = {
    errors: [],
    stats: { expected: 2, unexpected: 1, flaky: 0, skipped: 0 },
    suites: [{ specs: [
      { file: 'tests/e2e/prefetch.navshell.spec.ts', title: 'real navigation and the retired bindings exercise hover bundles and keyboard intent', tests: [result('passed')] },
      { file: 'tests/e2e/prefetch.navshell.spec.ts', title: 'offline signal records no successful prefetch for the same configured link', tests: [result('passed')] },
      { file: 'tests/e2e/prefetch.viewport.spec.ts', title: 'viewport fires once for real schedules navigation and for the retired template binding', tests: [result('failed')] },
      { file: 'other/private.ts', title: 'PRIVATE another test', tests: [] },
    ] }],
  };
  const output = summarizePrefetchCases(report);
  assert.deepEqual(output, { shell: 'passed', offline: 'passed', viewport: 'failed' });
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE|\.ts/);
  assert.equal(validatePrefetchResults(report, 1).pass, false);
});

test('missing, unexpected status and duplicate results become unknown', () => {
  const tests = [{results:[{status:'SECRET_INVALID_STATUS'}]}, {results:[{status:'passed'}]}];
  const report = {suites:[{specs:[{ file:'tests/e2e/prefetch.viewport.spec.ts',title:'viewport fires once for real schedules navigation and for the retired template binding',tests }]}]};
  assert.deepEqual(summarizePrefetchCases(report), { shell: 'unknown', offline: 'unknown', viewport: 'unknown' });
});

test('phase details are fixed per case and evidence rejects text from any unrecognized signal', () => {
  const annotations = [
    { type: 'fast-prefetch-phase', description: 'fixture-open' },
    { type: 'fast-prefetch-phase', description: 'offline-online-positive' },
    { type: 'fast-prefetch-signal', description: 'span-pending' },
    { type: 'fast-prefetch-signal', description: 'span-pending' },
    { type: 'fast-prefetch-signal', description: 'PRIVATE HOST' },
  ];
  const result = (status, description) => ({ results: [{ status, annotations: description ?
    [...annotations, { type: 'fast-prefetch-phase', description }] : annotations }] });
  const report = { suites: [{ specs: [
    { file: 'prefetch.navshell.spec.ts', title: 'real navigation and the retired bindings exercise hover bundles and keyboard intent', tests: [result('failed', 'PRIVATE PATH')] },
    { file: 'prefetch.navshell.spec.ts', title: 'offline signal records no successful prefetch for the same configured link', tests: [result('timedOut')] },
    { file: 'prefetch.viewport.spec.ts', title: 'viewport fires once for real schedules navigation and for the retired template binding', tests: [result('passed')] },
  ] }] };
  const output = summarizePrefetchPhases(report);
  assert.deepEqual(output, {
    shell: { phase: 'unknown', signals: ['span-pending'] },
    offline: { phase: 'offline-online-positive', signals: ['span-pending'] },
    viewport: null,
  });
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
});

test('weekly-schedule hover evidence exposes only pointer, span states and module result classes', () => {
  const annotations = [
    { type: 'fast-prefetch-phase', description: 'schedules-route-completion' },
    { type: 'schedules-evidence', description: JSON.stringify({
      entered: true, route: ['pending', 'pending', 'error', 'PRIVATE URL'], forms: ['completed'],
      overlay: [], moduleResponses: ['module-http-504', 'PRIVATE URL'], injected: 'PRIVATE HOST',
    }) },
  ];
  const report = { suites: [{ specs: [{file: 'prefetch.navshell.spec.ts',
    title: 'real navigation and the retired bindings exercise hover bundles and keyboard intent',
    tests: [{results: [{status: 'failed', annotations}]}],
  }] }] };
  const result = summarizePrefetchPhases(report);
  assert.deepEqual(result.shell, { phase: 'schedules-route-completion', signals: [], schedules: {
    entered: true, route: ['pending', 'error'], forms: ['completed'], overlay: [], moduleResponses: ['module-http-504'],
  } });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  annotations[1].description = 'PRIVATE MALFORMED JSON';
  assert.deepEqual(summarizePrefetchPhases(report).shell, { phase: 'schedules-route-completion', signals: [] });
});

test('shell failure diagnosis reaches the public log only as fixed enum lines and retains exit failure', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prefetch-shell-evidence-'));
  try {
    const reportPath = join(dir, 'report.json');
    const report = {
      errors: [], stats: { expected: 2, unexpected: 1, flaky: 0, skipped: 0 },
      suites: [{ specs: [{
        file: 'prefetch.navshell.spec.ts',
        title: 'real navigation and the retired bindings exercise hover bundles and keyboard intent',
        tests: [{ results: [{ status: 'failed', annotations: [
          { type: 'fast-prefetch-phase', description: 'schedules-route-completion' },
          { type: 'fast-prefetch-signal', description: 'span-pending' },
          { type: 'fast-prefetch-signal', description: 'PRIVATE_HOST' },
          { type: 'schedules-evidence', description: JSON.stringify({
            entered: true, route: ['pending', 'PRIVATE_ID'], forms: ['completed'], overlay: ['error'],
            moduleResponses: ['module-http-504', 'PRIVATE_URL'], arbitrary: 'PRIVATE_BODY',
          }) },
        ] }] }],
      }] }],
    };
    writeFileSync(reportPath, JSON.stringify(report));
    const result = spawnSync(process.execPath, [
      resolve('scripts/ci/check-prefetch-results.mjs'), reportPath, '1',
    ], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout, /PRIVATE_/);
    const expected = [
      'FAST_PREFETCH_SHELL_PHASE schedules-route-completion',
      'FAST_PREFETCH_SHELL_SIGNAL span-pending',
      'FAST_PREFETCH_SHELL_POINTER true',
      'FAST_PREFETCH_SHELL_SPAN route pending',
      'FAST_PREFETCH_SHELL_SPAN forms completed',
      'FAST_PREFETCH_SHELL_SPAN overlay error',
      'FAST_PREFETCH_SHELL_MODULE module-http-504',
    ];
    for (const line of expected) assert.ok(result.stdout.split('\n').includes(line), line);

    // Exercise only the real wrapper's publication boundary; the isolated runner
    // is a synthetic local fixture that emits a file and returns a failure.
    const scripts = join(dir, 'scripts/ci');
    mkdirSync(scripts, { recursive: true });
    copyFileSync(resolve('scripts/ci/browser-private-step.sh'),
      join(scripts, 'browser-private-step.sh'));
    writeFileSync(join(scripts, 'browser-step-isolated.sh'), '#!/bin/bash\ncat -- "$2"\nexit 1\n');
    const fixture = join(dir, 'fixture.log');
    writeFileSync(fixture, result.stdout + [
      'FAST_PREFETCH_SHELL_PHASE PRIVATE_PHASE',
      'FAST_PREFETCH_SHELL_SIGNAL span-pending PRIVATE_TRAILING',
      'FAST_PREFETCH_SHELL_POINTER PRIVATE_BOOL',
      'FAST_PREFETCH_SHELL_SPAN route PRIVATE_STATUS',
      'FAST_PREFETCH_SHELL_SPAN PRIVATE_KIND completed',
      'FAST_PREFETCH_SHELL_MODULE PRIVATE_MODULE',
      'FAST_PREFETCH_PHASES {"injected":"PRIVATE_RAW"}',
      'arbitrary PRIVATE_BODY',
      '',
    ].join('\n'));
    const publicLog = spawnSync('bash', ['scripts/ci/browser-private-step.sh', '--prefetch', fixture],
      { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } });
    assert.equal(publicLog.status, 1);
    assert.match(publicLog.stderr, /ISOLATED_BROWSER_STEP_FAILED exit=1/);
    assert.doesNotMatch(publicLog.stdout + publicLog.stderr, /PRIVATE_|FAST_PREFETCH_PHASES /);
    assert.deepEqual(publicLog.stdout.split('\n').filter(line => line.startsWith('FAST_PREFETCH_SHELL_')), expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
