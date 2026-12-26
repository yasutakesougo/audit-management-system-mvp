import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import YAML from 'yaml';
const wf=YAML.parse(fs.readFileSync('.github/workflows/nightly-health.yml','utf8'));
const e=wf.jobs['e2e-health'], p=wf.jobs['perf-health'];
const byId=(job,id)=>job.steps.find(s=>s.id===id);
const byName=(job,name)=>job.steps.find(s=>s.name===name);
test('schedule and dependencies unchanged: successful static and three unit shards retained',()=>{
 assert.deepEqual(wf.on.schedule,[{cron:'0 18 * * *'}]); assert.equal(wf.on.workflow_dispatch.inputs.serial.default,false);
 assert.deepEqual(wf.jobs['unit-health'].strategy.matrix.shard,[1,2,3]);
 assert.equal(byName(wf.jobs['unit-health'],'Upload unit memory diagnostics').with['retention-days'],14);
 for(const job of [e,p]){assert.deepEqual(job.needs,['static-health','unit-health']);assert.equal(job['runs-on'],'ubuntu-24.04');assert.deepEqual(job.permissions,{contents:'read'});assert.equal(job.steps[0].with['persist-credentials'],false); assert.equal(job.steps[0].with.ref,'${{ github.sha }}');assert.doesNotMatch(JSON.stringify(job),/secrets\.|NOTIFY_WEBHOOK|ci:e2e|run-perf-with-diagnostics/);}
});
test('only verified isolated browser calls run after namespace setup',()=>{
 const steps=e.steps;
 assert.equal(byId(e,'isolation').run,'bash scripts/ci/browser-step-isolated.sh setup');
 for(const id of ['preview','inventory','critical','broad']){
  const s=byId(e,id);assert.ok(steps.indexOf(s)>steps.indexOf(byId(e,'isolation')));assert.match(s.run,/browser-step-isolated\.sh run/);assert.match(s.run,/E2E_REQUIRE_SCHEDULE_DATA=1 E2E_SP_STUBS=1/);assert.notEqual(s['continue-on-error'],true);
 }
 assert.match(byId(e,'preview').run,/browser-runtime-ci\.mjs dist dist/);assert.match(byId(e,'preview').run,/browser-runtime-ci\.mjs served http:\/\/127\.0\.0\.1:5173/);
 assert.equal(byName(e,'Remove isolated namespace').if,'always()');
});
test('same four critical specs, whole synthetic selection, live is list-only, no false success',()=>{
 const inv=byId(e,'inventory').run,crit=byId(e,'critical').run,broad=byId(e,'broad').run;
 for(const name of ['transport-assignments-save-reflects-in-today','transport-assignments-week-bulk-apply-reflects-in-today','exception-center.transport-missing-driver-flow','transport-course-users-update-reflects-in-transport-assignments']){assert.ok(inv.includes(name));assert.ok(crit.includes(name));}
 assert.match(inv,/--grep '@live-sp' --list --reporter=json/);assert.match(inv,/--grep-invert '@live-sp' --list/);
 assert.match(broad,/--project=chromium --grep-invert '@live-sp'/);assert.doesNotMatch(broad,/--grep '@live-sp'|--grep-invert.*smoke/);
 for(const [name,run] of [['critical',crit],['broad',broad]]){assert.match(run,new RegExp(`verify-nightly-e2e\\.mjs reports/nightly-ci-private ${name}`));assert.match(run,/test "\$rc" -eq 0/);}
 assert.equal(byId(e,'broad').if,undefined); // Preserve critical gate; do not report a skipped broad phase as executed.
 assert.match(byName(e,'Summarize isolated nightly E2E').run,/NOT RUN/);
});
test('only safe count evidence and fresh isolated Perf JSON uploaded',()=>{
 const upload=byName(e,'Upload sanitized nightly E2E counts').with;
 assert.deepEqual(upload.path.trim().split('\n'),['reports/nightly-ci-safe/plan.json','reports/nightly-ci-safe/critical.json','reports/nightly-ci-safe/broad.json']);
 assert.equal(upload['retention-days'],7);assert.equal(upload['if-no-files-found'],'error');
 const perf=byId(p,'isolated_perf');assert.equal(perf.run,'bash scripts/ci/run-perf-isolated.sh perf');assert.deepEqual(Object.keys(perf.env).sort(),['PERF_CANDIDATE_SHA','PERF_EVIDENCE']);
 const perfUpload=byName(p,'Upload isolated perf evidence').with;
 assert.equal(perfUpload.path,perf.env.PERF_EVIDENCE);assert.equal(perfUpload['retention-days'],7);assert.equal(perfUpload['if-no-files-found'],'error');
});
test('Perf evidence identity is checked before upload and preserves original outcome',()=>{
 const bind=byId(p,'bind_perf'), perf=byId(p,'isolated_perf'), upload=byName(p,'Upload isolated perf evidence');
 assert.ok(bind);
 assert.ok(p.steps.indexOf(perf)<p.steps.indexOf(bind)&&p.steps.indexOf(bind)<p.steps.indexOf(upload));
 assert.equal(bind.run,'node scripts/ci/bind-nightly-perf-evidence.mjs');
 assert.equal(bind.if,"always() && (steps.isolated_perf.outcome == 'success' || steps.isolated_perf.outcome == 'failure')");
 assert.equal(bind.env.PERF_CANDIDATE_SHA,perf.env.PERF_CANDIDATE_SHA);
 assert.equal(bind.env.PERF_EVIDENCE,perf.env.PERF_EVIDENCE);
 assert.equal(bind.env.ISOLATED_PERF_OUTCOME,'${{ steps.isolated_perf.outcome }}');
 assert.equal(upload.if,"always() && steps.bind_perf.outcome == 'success'");
 assert.equal(bind['continue-on-error'],undefined);
 assert.ok(p.steps.some(s=>s.run==='node --test scripts/ci/__tests__/bind-nightly-perf-evidence.spec.mjs'));
});
