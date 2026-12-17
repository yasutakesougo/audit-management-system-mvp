import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const expected = new Map([['prefetch.navshell.spec.ts', 2], ['prefetch.viewport.spec.ts', 1]]);

export function validatePrefetchResults(value, exit) {
  const files = new Map();
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      const file = basename(spec.file);
      files.set(file, [...(files.get(file) ?? []), ...(spec.tests ?? [])]);
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  for (const suite of value?.suites ?? []) visit(suite);
  const counts = Object.fromEntries(['expected', 'unexpected', 'skipped', 'flaky'].map((key) => {
    const count = value?.stats?.[key];
    return [key, Number.isSafeInteger(count) && count >= 0 ? count : null];
  }));
  const pass = exit === 0 && value?.errors?.length === 0 &&
    counts.expected === 3 && counts.unexpected === 0 && counts.skipped === 0 && counts.flaky === 0 &&
    files.size === expected.size && [...expected].every(([file, n]) =>
      files.get(file)?.length === n && files.get(file).every((test) => test.expectedStatus === 'passed' &&
        test.status === 'expected' && test.results?.length === 1 && test.results[0].status === 'passed'));
  return { pass, ...counts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result;
  try {
    result = validatePrefetchResults(JSON.parse(readFileSync(process.argv[2], 'utf8')), Number(process.argv[3]));
  } catch {
    console.log('FAST_PREFETCH_REPORT_INVALID');
    process.exit(1);
  }
  console.log('FAST_PREFETCH ' + JSON.stringify(result));
  if (!result.pass) process.exit(1);
}
