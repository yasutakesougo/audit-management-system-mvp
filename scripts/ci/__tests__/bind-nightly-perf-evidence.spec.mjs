import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { bindNightlyPerfEvidence } from '../bind-nightly-perf-evidence.mjs';
const candidate = 'a'.repeat(40);
const workflow = 'b'.repeat(40);
const env = { PERF_CANDIDATE_SHA: candidate, GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '1', GITHUB_JOB: 'perf-health', GITHUB_WORKFLOW_SHA: workflow, ISOLATED_PERF_OUTCOME: 'success' };
const evidence = { status: 'pass', candidateSha: candidate, runId: null, attempt: null, job: null, workflowSha: null, fcpMs: 10452.76, network: { outsideDns: 0, outsideTcp: 0, insideDns: 10, insideTcp: 10 } };
test('binds null identity from checked-out source and outer runner without changing measurements', () => {
  const bound = bindNightlyPerfEvidence(evidence, env, candidate);
  assert.deepEqual(bound, { ...evidence, runId: '12345', attempt: '1', job: 'perf-health', workflowSha: workflow });
  assert.equal(evidence.runId, null);
  assert.deepEqual(bindNightlyPerfEvidence(bound, env, candidate), bound);
});
test('binds legitimate stopped evidence while preserving failure reason', () => {
  const stopped = { ...evidence, status: 'stop', reason: 'STOP1_NAMESPACE' };
  const bound = bindNightlyPerfEvidence(stopped, { ...env, ISOLATED_PERF_OUTCOME: 'failure' }, candidate);
  assert.equal(bound.status, 'stop'); assert.equal(bound.reason, stopped.reason);
});
test('rejects missing or malformed metadata and mismatched candidate/checkout/run', () => {
  for (const changes of [{ GITHUB_RUN_ID: '' }, { GITHUB_RUN_ATTEMPT: '0' }, { GITHUB_JOB: 'other' }, { GITHUB_WORKFLOW_SHA: 'wrong' }, { PERF_CANDIDATE_SHA: workflow }]) assert.throws(() => bindNightlyPerfEvidence(evidence, { ...env, ...changes }, candidate));
  for (const changes of [{ candidateSha: workflow }, { runId: '12346' }, { attempt: undefined }, { job: 'other' }, { workflowSha: candidate }]) assert.throws(() => bindNightlyPerfEvidence({ ...evidence, ...changes }, env, candidate));
  assert.throws(() => bindNightlyPerfEvidence(evidence, env, workflow));
});
test('rejects inconsistent stop/pass outcome without modifying evidence', () => {
  assert.throws(() => bindNightlyPerfEvidence(evidence, { ...env, ISOLATED_PERF_OUTCOME: 'failure' }, candidate));
  assert.throws(() => bindNightlyPerfEvidence({ ...evidence, status: 'stop' }, env, candidate));
  assert.throws(() => bindNightlyPerfEvidence(evidence, { ...env, ISOLATED_PERF_OUTCOME: 'skipped' }, candidate));
});

test('real CLI binds matching evidence atomically and leaves mismatched file untouched',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nightly-perf-binding-'));
 try {
  const actual=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  const file=path.join(dir,'perf.json');
  const fixture={...evidence,candidateSha:actual};
  fs.writeFileSync(file,JSON.stringify(fixture));
  const run=(changes={})=>spawnSync(process.execPath,['scripts/ci/bind-nightly-perf-evidence.mjs'],{encoding:'utf8',env:{...process.env,...env,PERF_CANDIDATE_SHA:actual,PERF_EVIDENCE:file,...changes}});
  const ok=run();
  assert.equal(ok.status,0); assert.equal(ok.stdout,''); assert.equal(ok.stderr,'');
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),bindNightlyPerfEvidence(fixture,{...env,PERF_CANDIDATE_SHA:actual},actual));
  const before=fs.readFileSync(file,'utf8');
  const rejected=run({GITHUB_RUN_ID:'12346'});
  assert.equal(rejected.status,1); assert.equal(rejected.stdout,''); assert.equal(rejected.stderr.trim(),'INVALID_NIGHTLY_PERF_EVIDENCE');
  assert.equal(fs.readFileSync(file,'utf8'),before);
  assert.deepEqual(fs.readdirSync(dir),['perf.json']);
 } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
