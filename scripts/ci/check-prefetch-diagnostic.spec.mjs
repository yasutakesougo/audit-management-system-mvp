import assert from 'node:assert/strict';
import { test } from 'node:test';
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
