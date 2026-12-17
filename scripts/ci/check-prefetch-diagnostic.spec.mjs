import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizePrefetchCases, validatePrefetchResults } from './check-prefetch-results.mjs';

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
