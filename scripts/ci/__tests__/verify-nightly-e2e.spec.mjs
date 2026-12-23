import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPlan,verifyExecution} from '../verify-nightly-e2e.mjs';
const critical=['transport-assignments-save-reflects-in-today.spec.ts','transport-assignments-week-bulk-apply-reflects-in-today.spec.ts','exception-center.transport-missing-driver-flow.spec.ts','transport-course-users-update-reflects-in-transport-assignments.spec.ts'].map(f=>[f,'critical']);
const live=['DriftEventsLog_v2','Diagnostics_Reports','Schedules'].map(x=>['diagnose.schema_dump.spec.ts',`@live-sp Targeted Schema Check for 400 Errors › Check fields for ${x}`]);
const synthetic=[...critical,['some.spec.ts','synthetic']];
const report=(pairs)=>({errors:[],suites:pairs.map(([file,title])=>({file,title:file,specs:[{file,title,tests:[{projectName:'chromium'}]}]}))});
const inputs=()=>({full:report([...synthetic,...live]),synthetic:report(synthetic),live:report(live),critical:report(critical)});
const xml=(pairs,states=pairs.map(()=>''))=>`<testsuites tests="${pairs.length}" failures="${states.filter(x=>x==='failure').length}" skipped="${states.filter(x=>x==='skipped').length}" errors="0"><testsuite>${pairs.map(([f,t],i)=>`<testcase classname="${f}" name="${t}">${states[i]?`<${states[i]}/>`:''}</testcase>`).join('')}</testsuite></testsuites>`;
test('partition covers all and exact live 3, full critical subset',()=>assert.deepEqual(verifyPlan(inputs()),{full:8,synthetic:5,liveExcluded:3,critical:4}));
test('missing selection, overlap, new live, critical subset typo, duplicate identity fail',()=>{for(const patch of [{synthetic:report(critical)},{synthetic:report([...synthetic,...live.slice(0,1)])},{full:report([...synthetic,...live,['diagnose.schema_dump.spec.ts','new live']]),live:report([...live,['diagnose.schema_dump.spec.ts','new live']])},{critical:report(critical.slice(0,3))},{full:report([...synthetic,...live,live[0]])}])assert.throws(()=>verifyPlan({...inputs(),...patch}));});
test('exact passed coverage succeeds; explicit partial skips preserve outcome',()=>{assert.equal(verifyExecution(report(synthetic),xml(synthetic)).status,'pass');assert.deepEqual(verifyExecution(report(synthetic),xml(synthetic,['skipped','','','',''])),{status:'pass_with_skips',expected:5,reported:5,passed:4,failed:0,skipped:1});});
test('test failure or all skipped cannot pass',()=>{assert.equal(verifyExecution(report(synthetic),xml(synthetic,['failure','','','',''])).reason,'TEST_FAILURE');assert.equal(verifyExecution(report(synthetic),xml(synthetic,synthetic.map(()=> 'skipped'))).reason,'ZERO_EXECUTION');});
test('missing, extra, duplicate or malformed XML fails closed',()=>{for(const value of [xml(synthetic.slice(1)),xml([...synthetic,['other.spec.ts','extra']]),xml([...synthetic.slice(0,4),synthetic[0]]),xml(synthetic).replace('</testsuites>',''),xml(synthetic).replace('tests="5"','tests="4"')])assert.throws(()=>verifyExecution(report(synthetic),value));});

test('failure evidence uses only stable identity digests and allowlisted critical spec names',()=>{
 const pairs=[...critical,['some.spec.ts','PRIVATE-TITLE']];
 const failure=xml(pairs,['failure','','','','failure']).replaceAll('<failure/>','<failure message="PRIVATE-MESSAGE">PRIVATE-STACK</failure>');
 const result=verifyExecution(report(pairs),failure);
 assert.equal(result.status,'fail');
 assert.equal(result.reason,'TEST_FAILURE');
 assert.equal(result.failed,2);
 assert.equal(result.failureDetails.length,2);
 for(const d of result.failureDetails)assert.match(d.identitySha256,/^[0-9a-f]{64}$/);
 assert.deepEqual(result.failureDetails.map(d=>d.criticalSpec).sort(),[null,critical[0][0]].sort());
 assert.equal(new Set(result.failureDetails.map(d=>d.identitySha256)).size,2);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|some\.spec\.ts|PRIVATE-STACK/);
 assert.deepEqual(verifyExecution(report(pairs),failure).failureDetails,result.failureDetails);
});
test('failure category reports only bounded classification and critical spec line',()=>{
 const failure=xml(critical,['failure','','','']).replace('<failure/>','<failure message="PRIVATE">TimeoutError: locator.click: Timeout 30000ms exceeded.&#10; at /home/runner/work/repo/tests/e2e/transport-assignments-save-reflects-in-today.spec.ts:87:12&#10;PRIVATE-STACK</failure>');
 const d=verifyExecution(report(critical),failure).failureDetails[0];
 assert.equal(d.category,'timeout');
 assert.equal(d.criticalSpecLine,87);
 assert.doesNotMatch(JSON.stringify(d),/PRIVATE|\/home\/runner/);
});
