import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyNurseSmoke } from '../verify-nurse-smoke.mjs';

const fixtures=[
 ['nurse.roster-handshake.spec.ts','@ci-smoke nurse roster handshake','navigating to /daily/health redirects to nurse observation workspace','skipped'],
 ['nurse.query-normalization.spec.ts','@ci-smoke nurse query normalization','missing user/date -> falls back to first active and today','skipped'],
 ['nurse.query-normalization.spec.ts','@ci-smoke nurse query normalization','invalid user/date -> normalized in-place','skipped'],
 ['nurse.sync-status.spec.ts','@ci-smoke nurse sync telemetry','queued observation flushes when returning online','skipped'],
 ['nurse.bp.sync.spec.ts','Nurse BP panel sync flow','enqueues blood pressure & pulse values then flushes pending queue','passed'],
 ['nurse.bp.sync.spec.ts','Nurse BP panel sync flow','Alt+S emits BP success feedback','passed'],
 ['nurse.bp.sync.spec.ts','Nurse BP panel sync flow','marks out-of-range measurements as invalid','passed']
];
const report=()=>({errors:[],stats:{expected:3,unexpected:0,skipped:4,flaky:0},suites:fixtures.map(([file,group,title,status])=>({file,title:file,suites:[{file,title:group,specs:[{file,title,tests:[{projectName:'chromium',expectedStatus:status,status:status==='passed'?'expected':'skipped',results:[{status}]}]}]}]}))});
const t=(report,i)=>report.suites[i].suites[0].specs[0].tests[0];
test('exact three active passes and four legacy skips are separate and valid',()=>{
 assert.deepEqual(verifyNurseSmoke(report(),0),{passed:3,failed:0,skipped:4,flaky:0,activePassed:3,activeExpected:3,legacySkipped:4,legacyExpected:4});
});
test('zero execution, missing, duplicate, extra, wrong project or identity must fail',()=>{
 for(const mutate of [
  r=>{r.suites=[];r.stats.expected=0;r.stats.skipped=0;},
  r=>r.suites.splice(4),
  r=>r.suites.push(r.suites[4]),
  r=>r.suites.push({...r.suites[4],title:'private'}),
  r=>t(r,4).projectName='smoke',
  r=>r.suites[4].suites[0].specs[0].title='PRIVATE',
 ]) {const r=report();mutate(r);assert.throws(()=>verifyNurseSmoke(r,0));}
});
test('active skip, expected fail, flaky or retry, legacy activation, inconsistent counts, errors and nonzero exit fail',()=>{
 for(const mutate of [
  r=>{t(r,4).results[0].status='skipped';},
  r=>{t(r,4).expectedStatus='failed';t(r,4).results[0].status='failed';},
  r=>{t(r,4).results.unshift({status:'failed'});t(r,4).status='flaky';},
  r=>{t(r,4).results.push({status:'passed'});},
  r=>{t(r,0).expectedStatus='passed';t(r,0).results[0].status='passed';},
  r=>r.stats.expected=4,r=>r.stats.flaky=1,r=>r.errors.push({message:'PRIVATE'}),
  r=>t(r,4).results=[],
 ]) {const r=report();mutate(r);assert.throws(()=>verifyNurseSmoke(r,0));}
 assert.throws(()=>verifyNurseSmoke(report(),1));assert.throws(()=>verifyNurseSmoke(null,0));
});
