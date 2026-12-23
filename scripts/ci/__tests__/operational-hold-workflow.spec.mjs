import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import YAML from 'yaml';
const workflows=[
 ['nightly-runtime-patrol','runtime-patrol','0 21 * * *','RUNTIME_WRITE_PATH_NOT_APPROVED'],
 ['nightly-zombie-purge','purge','15 19 * * *','DESTRUCTIVE_PURGE_NOT_APPROVED'],
 ['integration-dailyops','dailyops','30 17 * * *','TEST_TARGET_NOT_VERIFIED'],
 ['integration-staff','staff','35 17 * * *','TEST_TARGET_NOT_VERIFIED'],
 ['integration-users','users','35 17 * * *','TEST_TARGET_NOT_VERIFIED'],
];
for(const [name,legacy,cron,reason] of workflows)test(name+' explicitly blocks live operations for every event',()=>{
 const wf=YAML.parse(fs.readFileSync('.github/workflows/'+name+'.yml','utf8'));
 assert.deepEqual(wf.on.schedule,[{cron}]);assert.ok(Object.hasOwn(wf.on,'workflow_dispatch'));
 assert.deepEqual(Object.keys(wf.on).sort(),['schedule','workflow_dispatch']);
 assert.deepEqual(wf.permissions,{});
 assert.deepEqual(Object.keys(wf.jobs).sort(),[legacy,'operational-hold'].sort());
 assert.equal(wf.jobs[legacy].if,'${{ false }}');assert.ok(!wf.jobs[legacy].permissions);
 const hold=wf.jobs['operational-hold'];
 assert.equal(hold['runs-on'],'ubuntu-24.04');
 assert.deepEqual(hold.permissions,{});
 assert.ok(!hold.if&&!hold.needs&&!hold.environment&&!hold.env);
 assert.equal(hold.steps.length,1);
 assert.deepEqual(Object.keys(hold.steps[0]).sort(),['name','run'].sort());
 assert.equal(hold.steps[0].run,
 "printf '%s\\n' 'status=BLOCKED_NOT_RUN' 'reason="+reason+"' \\\n  \"run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT sha=$GITHUB_SHA\" >> \"$GITHUB_STEP_SUMMARY\"\nexit 1\n");
});
