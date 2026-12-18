import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const states = new Set(['success','failure','cancelled','skipped']);
const outcome = v => states.has(v) ? v : 'not_run';
const count = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
const ratio = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
const bool = v => typeof v === 'boolean' ? v : null;
export function fastEvidence(env) {
  return Object.fromEntries(
    ['isolation','build','prefetch','hud','users','nurseBp','bundle','home','dashboard']
      .map((name,i)=>[name,outcome(env['FAST_'+i])]),
  );
}
export function smokeEvidence(raw, env, reportAvailable) {
  const p=raw?.playwright, c=raw?.codeHealth, x=raw?.exitCriteria;
  const fields=['total','passed','failed','flaky','skipped','timedOut'];
  const available=reportAvailable && fields.every(k=>count(p?.[k])!==null) && count(p.total)>0;
  return {
    evidence:available?'available':'unavailable',
    outcomes:{core:outcome(env.SMOKE_CORE),all:outcome(env.SMOKE_ALL)},
    playwright:{...Object.fromEntries(fields.map(k=>[k,available?count(p[k]):null])),flakyRate:available?ratio(p.flakyRate):null},
    codeHealth:{
      waitForTimeout:{total:count(c?.waitForTimeout?.total)},
      skippedTests:{total:count(c?.skippedTests?.total)},
      absoluteAssertions:{total:count(c?.absoluteAssertions?.total),risky:count(c?.absoluteAssertions?.risky)},
    },
    exitCriteria:{
      waitForTimeoutLe10:bool(x?.waitForTimeoutLe10),
      skippedTestsEq0:bool(x?.skippedTestsEq0),
      flakyRateLt5:available?bool(x?.flakyRateLt5):null,
      allMet:available?bool(x?.allMet):null,
    },
  };
}
function readJson(path) {
  try { return JSON.parse(readFileSync(path,'utf8')); } catch { return null; }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const mode=process.argv[2];
  const data=mode==='smoke'
    ? smokeEvidence(readJson('stability-metrics.json'),process.env,Array.isArray(readJson('test-results/results.json')?.suites))
    : mode==='fast'?fastEvidence(process.env):null;
  if(!process.env.RUNNER_TEMP||!data)process.exit(2);
  writeFileSync(join(process.env.RUNNER_TEMP,mode==='fast'?'fast-evidence.json':'stability-metrics.json'),
    JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});
}
