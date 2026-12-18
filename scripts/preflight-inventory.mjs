import { readFileSync } from 'node:fs';
function assert(condition) { if (!condition) throw new Error('invalid'); }
function read(file) { return JSON.parse(readFileSync(file,'utf8')); }
function inventory(report) {
  const entries = new Map();
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      assert(typeof spec.file === 'string' && Number.isInteger(spec.line) && Number.isInteger(spec.column) && typeof spec.title === 'string' && Array.isArray(spec.tests));
      for (const test of spec.tests) {
        assert(typeof test.projectId === 'string');
        const key = JSON.stringify([test.projectId, spec.file, spec.line, spec.column, spec.title]);
        assert(!entries.has(key));
        entries.set(key, true);
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  assert(Array.isArray(report.suites));
  for (const suite of report.suites) visit(suite);
  assert(entries.size > 0);
  return entries;
}
function same(a,b) { return a.size === b.size && [...a.keys()].every(k => b.has(k)); }
const [mode,...args] = process.argv.slice(2);
try {
  if (mode === 'union' && args.length === 9) {
    const [all,...parts] = args.map(a => inventory(read(a)));
    const union = new Map();
    for (const part of parts) for (const key of part.keys()) {
      assert(!union.has(key));
      union.set(key, true);
    }
    assert(same(all,union));
    console.log('PREFLIGHT_UNION ' + JSON.stringify({ total:all.size, shards:parts.map(p=>p.size), missing:0, duplicate:0 }));
  } else if (mode === 'result' && args.length === 3) {
    const planned = inventory(read(args[0]));
    const report = read(args[1]);
    assert(same(planned,inventory(report)));
    const { expected:passed, unexpected:failed, flaky, skipped } = report.stats ?? {};
    const counts = [passed,failed,flaky,skipped];
    assert(counts.every(n=>Number.isSafeInteger(n)&&n>=0) && counts.reduce((a,b)=>a+b,0)===planned.size);
    console.log('PREFLIGHT_RESULT ' + JSON.stringify({ total:planned.size, passed, failed, flaky, skipped }));
    if (passed+failed+flaky===0) { console.error('PREFLIGHT_STOP_ZERO_EXECUTED'); process.exitCode=1; }
    else if (args[2]!=='0'||failed!==0) process.exitCode=1;
  } else assert(false);
} catch {
  console.error(mode === 'union' ? 'PREFLIGHT_STOP_UNION' : 'PREFLIGHT_STOP_REPORT');
  process.exitCode=1;
}
