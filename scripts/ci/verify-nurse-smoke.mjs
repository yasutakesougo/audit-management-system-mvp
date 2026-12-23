import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const expected = new Map([
 ['nurse.roster-handshake.spec.ts::@ci-smoke nurse roster handshake › navigating to /daily/health redirects to nurse observation workspace','skipped'],
 ['nurse.query-normalization.spec.ts::@ci-smoke nurse query normalization › missing user/date -> falls back to first active and today','skipped'],
 ['nurse.query-normalization.spec.ts::@ci-smoke nurse query normalization › invalid user/date -> normalized in-place','skipped'],
 ['nurse.sync-status.spec.ts::@ci-smoke nurse sync telemetry › queued observation flushes when returning online','skipped'],
 ['nurse.bp.sync.spec.ts::Nurse BP panel sync flow › enqueues blood pressure & pulse values then flushes pending queue','passed'],
 ['nurse.bp.sync.spec.ts::Nurse BP panel sync flow › Alt+S emits BP success feedback','passed'],
 ['nurse.bp.sync.spec.ts::Nurse BP panel sync flow › marks out-of-range measurements as invalid','passed'],
]);
const fail=(reason)=>{throw new Error(reason)};
const reasons=new Set(['NURSE_INVALID_REPORT','NURSE_INVALID_IDENTITY','NURSE_INCOMPLETE_INVENTORY','NURSE_INVALID_EXECUTION','NURSE_INVALID_COUNTS','NURSE_PLAYWRIGHT_FAILURE']);
export function verifyNurseSmoke(report,exitCode) {
 if(!report||!Array.isArray(report.errors)||report.errors.length||!Array.isArray(report.suites))fail('NURSE_INVALID_REPORT');
 if(!Number.isInteger(exitCode)||exitCode!==0)fail('NURSE_PLAYWRIGHT_FAILURE');
 const seen=new Set();
 let activePassed=0,legacySkipped=0;
 function walk(suites,ancestors=[]){
  for(const suite of suites){
   if(typeof suite?.title!=='string'||!Array.isArray(suite.specs??[])||!Array.isArray(suite.suites??[]))fail('NURSE_INVALID_REPORT');
   const next=suite.file===suite.title?ancestors:[...ancestors,suite.title];
   for(const spec of suite.specs??[]){
    if(typeof spec.file!=='string'||typeof spec.title!=='string'||!Array.isArray(spec.tests)||spec.tests.length!==1)fail('NURSE_INVALID_IDENTITY');
    const identity=spec.file+'::'+[...next,spec.title].join(' › ');
    const status=expected.get(identity);
    if(!status||seen.has(identity))fail('NURSE_INVALID_IDENTITY');
    seen.add(identity);
    const t=spec.tests[0], outcome=status==='passed'?'expected':'skipped';
    if(t?.projectName!=='chromium'||t.expectedStatus!==status||t.status!==outcome||!Array.isArray(t.results)||t.results.length!==1||t.results[0]?.status!==status)fail('NURSE_INVALID_EXECUTION');
    if(status==='passed')activePassed++;else legacySkipped++;
   }
   walk(suite.suites??[],next);
  }
 }
 walk(report.suites);
 if(seen.size!==expected.size||activePassed!==3||legacySkipped!==4)fail('NURSE_INCOMPLETE_INVENTORY');
 const s=report.stats;
 if(!s||s.expected!==3||s.unexpected!==0||s.skipped!==4||s.flaky!==0)fail('NURSE_INVALID_COUNTS');
 // The original top-level counters remain available. Active and retired suites are explicit.
 return {passed:activePassed,failed:0,skipped:legacySkipped,flaky:0,activePassed,activeExpected:3,legacySkipped,legacyExpected:4};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 try {
  const result=verifyNurseSmoke(JSON.parse(fs.readFileSync(process.argv[2],'utf8')),Number(process.argv[3]));
  console.log('NURSE_RESULT '+JSON.stringify(result));
 } catch(e) {
  console.error(reasons.has(e?.message)?e.message:'NURSE_INVALID_REPORT');process.exitCode=1;
 }
}
