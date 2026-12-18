import assert from 'node:assert/strict';
const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
import { validatePrefetchResults } from './check-prefetch-results.mjs';

const valid = () => {
  const one = () => ({ expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed' }] });
  return {
    errors: [],
    stats: { expected: 3, skipped: 0, flaky: 0, unexpected: 0 },
    suites: [{ suites: [
      { specs: [
        { file: 'tests/e2e/prefetch.navshell.spec.ts', tests: [one(), one()] },
        { file: 'tests/e2e/prefetch.viewport.spec.ts', tests: [one()] },
      ] },
    ] }],
  };
};

test('requires both spec files and all three first-pass test cases', () => {
  assert.equal(validatePrefetchResults(valid(), 0).pass, true);
  const missing = valid();
  missing.suites[0].suites[0].specs.pop();
  assert.equal(validatePrefetchResults(missing, 0).pass, false);
  assert.equal(validatePrefetchResults(valid(), 1).pass, false);
});

test('zero execution, skips, retries and malformed reports are not a pass', () => {
  for (const [key, value] of [['expected', 0], ['skipped', 1], ['flaky', 1], ['unexpected', 1]]) {
    const report = valid();
    report.stats[key] = value;
    assert.equal(validatePrefetchResults(report, 0).pass, false);
  }
  const retried = valid();
  retried.suites[0].suites[0].specs[0].tests[0].results.unshift({ status: 'failed' });
  assert.equal(validatePrefetchResults(retried, 0).pass, false);
  assert.equal(validatePrefetchResults({}, 0).pass, false);
});
