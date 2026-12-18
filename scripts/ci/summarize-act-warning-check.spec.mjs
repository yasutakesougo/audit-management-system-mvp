import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');

test('act failure summary emits only the validated count, never report details', () => {
  const dir = mkdtempSync(join(tmpdir(), 'act-check-'));
  try {
    const source = join(dir, 'input.json');
    const dest = join(dir, 'summary.md');
    const scenarios = [
      [JSON.stringify({ totalWarnings: 1786, raw: '<private report>' }), /Warnings detected: 1786/],
      [JSON.stringify({ totalWarnings: 0 }), /Warnings detected: 0/],
      [JSON.stringify({ totalWarnings: '<private report>' }), /Warning count unavailable/],
      [JSON.stringify({ totalWarnings: -1 }), /Warning count unavailable/],
      ['<private report>', /Warning count unavailable/],
      [null, /Warning count unavailable/],
    ];
    for (const [input, expected] of scenarios) {
      if (input === null) rmSync(source, { force: true });
      else writeFileSync(source, input);
      rmSync(dest, { force: true });
      const output = execFileSync(process.execPath, ['scripts/ci/summarize-act-warning-check.mjs', source], {
        encoding: 'utf8', env: { GITHUB_STEP_SUMMARY: dest },
      });
      assert.equal(output, '');
      const report = readFileSync(dest, 'utf8');
      assert.match(report, expected);
      assert.doesNotMatch(report, /private report/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
