import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,statSync,symlinkSync,linkSync,existsSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {runPhase} from '../generate-deep-producer-receipt.mjs';
const lanes=['app-a11y','fixture-memory','sp-stub','transport-date-check','implementation-hot','general'];
const kinds=['bootstrap','junit','results','taxonomy','coverage','audit'];
const sha=b=>createHash('sha256').update(b).digest('hex');
const matrix=selected=>JSON.stringify({include:selected.map(lane=>({lane,artifact_suffix:lane}))});
const routeEnv={GITHUB_EVENT_NAME:'pull_request',SHADOW_EVENT:'pull_request',SHADOW_SCOPE:'full',SHADOW_MATRIX:matrix(lanes),SHADOW_LANE:'general',SHADOW_SUFFIX:'general'};
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'deep-producer-fixture-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const workspace=join(root,'workspace'),runner=join(root,'runner');mkdirSync(workspace);mkdirSync(runner);
 const git=(args)=>{const p=spawnSync('git',args,{cwd:workspace,encoding:'utf8',env:{PATH:process.env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'}});assert.equal(p.status,0,p.stderr);return p.stdout.trim()};
 git(['init','-q']);git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','synthetic']);
 const head=git(['rev-parse','HEAD']);
 const env={...routeEnv,GITHUB_REPOSITORY:'yasutakesougo/audit-management-system-mvp',GITHUB_RUN_ID:'12345',GITHUB_RUN_ATTEMPT:'2',SOURCE_HEAD_SHA:head,GITHUB_WORKSPACE:workspace,RUNNER_TEMP:runner,GITHUB_OUTPUT:join(root,'output')};
 writeFileSync(env.GITHUB_OUTPUT,'');
 const suffix='12345-general',paths={
  bootstrap:join(workspace,'reports/e2e-bootstrap/bootstrap-diagnostics.json'),
  junit:join(runner,'deep-safe/junit-e2e-deep-'+suffix+'.xml'),
  results:join(runner,'deep-safe/results.json'),
  taxonomy:join(runner,'deep-safe/deep-e2e-taxonomy-'+suffix+'.json'),
  coverage:join(runner,'deep-safe/deep-e2e-coverage-'+suffix+'.json'),
  audit:join(runner,'deep-safe/deep-cancel-audit.json'),
 };
 const dir=join(runner,'deep-producer-shadow-12345-2-general'),receipt=join(dir,'producer-receipt.json');
 function stage(){for(const kind of kinds){mkdirSync(dirname(paths[kind]),{recursive:true});writeFileSync(paths[kind],Buffer.from('synthetic-'+kind))}}
 function output(key){const lines=readFileSync(env.GITHUB_OUTPUT,'utf8').split('\n').filter(x=>x.startsWith(key+'='));return lines.at(-1)?.slice(key.length+1)}
 function start(){const r=runPhase('start',env);assert.equal(r.status,'READY',r.code);env.SHADOW_START_OUTCOME='success';env.SHADOW_START_SHA=output('start_sha256');assert.match(env.SHADOW_START_SHA,/^[a-f0-9]{64}$/)}
 function prepare(){env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='success';const r=runPhase('prepare',env);assert.equal(r.status,'READY',r.code);env.SHADOW_PRE_OUTCOME='success';env.SHADOW_PRE_SHA=output('snapshot_sha256');assert.match(env.SHADOW_PRE_SHA,/^[a-f0-9]{64}$/)}
 function uploads(){for(let i=0;i<kinds.length;i++){const key=kinds[i].toUpperCase();env['SHADOW_'+key+'_OUTCOME']='success';env['SHADOW_'+key+'_ID']=String(1000+i);env['SHADOW_'+key+'_DIGEST']=sha('archive-fixture-'+i)}env.SHADOW_TEST_OUTCOME='success'}
 function setup(){start();stage();prepare();uploads()}
 return {root,workspace,runner,env,paths,dir,receipt,git,start,stage,prepare,uploads,setup,output};
}
function hold(f,phase){const r=runPhase(phase,f.env);assert.equal(r.status,'HOLD',r.code);assert.ok(r.code);assert.ok(!existsSync(f.receipt));assert.ok(!JSON.stringify(r).includes('synthetic-'));return r}
test('complete six exact staged hashes, current upload ids/ZIP digests, receipt only after postverify',t=>{
 const f=fixture(t);f.setup();const r=runPhase('finish',f.env);assert.equal(r.status,'READY');assert.equal(f.output('receipt_ready'),'true');
 const out=JSON.parse(readFileSync(f.receipt,'utf8'));
 assert.equal(out.run,'12345');assert.equal(out.attempt,'2');assert.equal(out.lane,'general');assert.equal(out.sourceHeadSha,f.env.SOURCE_HEAD_SHA);assert.equal(out.checkoutSha,f.env.SOURCE_HEAD_SHA);
 assert.equal(out.receiptName,'deep-producer-receipt-12345-2-general');assert.equal(out.entries.length,6);
 for(const e of out.entries){assert.equal(e.memberSha256,sha(readFileSync(f.paths[e.kind])));assert.equal(e.archiveSha256,f.env['SHADOW_'+e.kind.toUpperCase()+'_DIGEST']);assert.notEqual(e.memberSha256,e.archiveSha256);assert.ok(!JSON.stringify(e).includes(f.root))}
 assert.equal(statSync(f.dir).mode&0o777,0o700);assert.ok(!JSON.stringify(out).includes('synthetic-'));
});
test('failed test outcome may retain evidence receipt, never asserts business PASS',t=>{
 const f=fixture(t);f.setup();f.env.SHADOW_TEST_OUTCOME='failure';assert.equal(runPhase('finish',f.env).status,'READY');
 const r=JSON.parse(readFileSync(f.receipt,'utf8'));assert.equal(r.testOutcome,'failure');assert.ok(!JSON.stringify(r).includes('PASS'));
});
for(const event of ['schedule','workflow_dispatch'])for(const scope of event==='schedule'?['light','full']:['manual-single','full']){
 test('excluded '+event+' '+scope+' never reads paths or writes output',()=>{
  let touched=0;const e={...routeEnv,GITHUB_EVENT_NAME:event,SHADOW_EVENT:event,SHADOW_SCOPE:scope,SHADOW_MATRIX:matrix(scope==='full'?lanes:['transport-date-check']),SHADOW_LANE:scope==='full'?'general':'transport-date-check',SHADOW_SUFFIX:scope==='full'?'general':'transport-date-check'};
  Object.defineProperty(e,'GITHUB_WORKSPACE',{get(){touched++;throw Error('secret')}});Object.defineProperty(e,'RUNNER_TEMP',{get(){touched++;throw Error('secret')}});
  assert.equal(runPhase('start',e).status,'NOT_APPLICABLE');assert.equal(touched,0);
 });
}
for(const [name,mutate] of [
 ['PR light contradictory',e=>e.SHADOW_SCOPE='light'],['unknown event',e=>e.SHADOW_EVENT='other'],['event mismatch',e=>e.GITHUB_EVENT_NAME='push'],
 ['wrong suffix',e=>e.SHADOW_SUFFIX='sp-stub'],['wrong lane',e=>e.SHADOW_LANE='unknown'],['matrix missing lane',e=>e.SHADOW_MATRIX=matrix(lanes.slice(1))],
 ['matrix duplicate lane',e=>e.SHADOW_MATRIX=matrix([...lanes.slice(1),lanes[1]])],['malformed matrix',e=>e.SHADOW_MATRIX='{'],
 ['invalid attempt',e=>e.GITHUB_RUN_ATTEMPT='1\nprivate-secret'],['invalid run id',e=>e.GITHUB_RUN_ID='../path'],
 ['wrong repository',e=>e.GITHUB_REPOSITORY='other/repo'],['checkout mismatch',e=>e.SOURCE_HEAD_SHA='a'.repeat(40)],
])test(name,t=>{const f=fixture(t);mutate(f.env);hold(f,'start')});
for(const kind of kinds){
 test('stale file before start '+kind,t=>{const f=fixture(t);mkdirSync(dirname(f.paths[kind]),{recursive:true});writeFileSync(f.paths[kind],'old');hold(f,'start')});
 test('missing file before prepare '+kind,t=>{const f=fixture(t);f.start();f.stage();rmSync(f.paths[kind]);f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='success';hold(f,'prepare')});
 test('posthash changed file '+kind,t=>{const f=fixture(t);f.setup();writeFileSync(f.paths[kind],'changed');hold(f,'finish')});
 test('posthash removed file '+kind,t=>{const f=fixture(t);f.setup();rmSync(f.paths[kind]);hold(f,'finish')});
 test('failed upload '+kind,t=>{const f=fixture(t);f.setup();f.env['SHADOW_'+kind.toUpperCase()+'_OUTCOME']='failure';hold(f,'finish')});
 test('skipped upload '+kind,t=>{const f=fixture(t);f.setup();f.env['SHADOW_'+kind.toUpperCase()+'_OUTCOME']='skipped';hold(f,'finish')});
 test('cancelled upload '+kind,t=>{const f=fixture(t);f.setup();f.env['SHADOW_'+kind.toUpperCase()+'_OUTCOME']='cancelled';hold(f,'finish')});
 test('missing archive digest '+kind,t=>{const f=fixture(t);f.setup();delete f.env['SHADOW_'+kind.toUpperCase()+'_DIGEST'];hold(f,'finish')});
 test('missing artifact id '+kind,t=>{const f=fixture(t);f.setup();delete f.env['SHADOW_'+kind.toUpperCase()+'_ID'];hold(f,'finish')});
}
test('duplicate uploaded IDs HOLD',t=>{const f=fixture(t);f.setup();f.env.SHADOW_BOOTSTRAP_ID=f.env.SHADOW_JUNIT_ID;hold(f,'finish')});
test('archive digest identical member digest HOLD',t=>{const f=fixture(t);f.setup();f.env.SHADOW_BOOTSTRAP_DIGEST=sha(readFileSync(f.paths.bootstrap));hold(f,'finish')});
test('digest prefix/malformed/uppercase HOLD',t=>{const f=fixture(t);f.setup();f.env.SHADOW_BOOTSTRAP_DIGEST='sha256:'+sha('fake');hold(f,'finish')});
test('invalid numeric ID HOLD',t=>{const f=fixture(t);f.setup();f.env.SHADOW_BOOTSTRAP_ID='0';hold(f,'finish')});
test('bootstrap capture failure despite files HOLD',t=>{const f=fixture(t);f.start();f.stage();f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='failure';hold(f,'prepare')});
test('pre skipped despite valid-looking staged evidence HOLD',t=>{const f=fixture(t);f.setup();f.env.SHADOW_PRE_OUTCOME='skipped';hold(f,'finish')});
test('pre SHA mismatch HOLD',t=>{const f=fixture(t);f.setup();f.env.SHADOW_PRE_SHA='f'.repeat(64);hold(f,'finish')});
test('start SHA mismatch HOLD',t=>{const f=fixture(t);f.start();f.stage();f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='success';f.env.SHADOW_START_SHA='f'.repeat(64);hold(f,'prepare')});
test('old attempt state cannot be reused',t=>{const f=fixture(t);f.setup();f.env.GITHUB_RUN_ATTEMPT='3';hold(f,'finish')});
test('same attempt root cannot be initialized twice',t=>{const f=fixture(t);f.start();hold(f,'start')});
test('existing receipt cannot be overwritten',t=>{
 const f=fixture(t);f.setup();writeFileSync(f.receipt,'prior');const r=runPhase('finish',f.env);assert.equal(r.status,'HOLD');assert.equal(readFileSync(f.receipt,'utf8'),'prior');assert.notEqual(f.output('receipt_ready'),'true');
});
test('pre snapshot rewrite with altered upload bytes cannot be accepted',t=>{
 const f=fixture(t);f.setup();const p=join(f.dir,'pre.json');chmodSync(p,0o600);writeFileSync(p,'{}');hold(f,'finish');
});
test('symlink stage member never follows',t=>{
 const f=fixture(t);f.start();f.stage();rmSync(f.paths.audit);symlinkSync(f.paths.coverage,f.paths.audit);f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='success';hold(f,'prepare');
});
test('hardlinked stage member rejected',t=>{
 const f=fixture(t);f.start();f.stage();rmSync(f.paths.audit);linkSync(f.paths.coverage,f.paths.audit);f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='success';hold(f,'prepare');
});
test('symlink ancestor rejected even before stage exists',t=>{
 const f=fixture(t);mkdirSync(join(f.root,'other'));symlinkSync(join(f.root,'other'),join(f.runner,'deep-safe'));hold(f,'start');
});
test('oversize staged member HOLD',t=>{
 const f=fixture(t);f.start();f.stage();writeFileSync(f.paths.results,Buffer.alloc(256*1024+1,65));f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='success';hold(f,'prepare');
});
test('same bytes replaced on different inode HOLD',t=>{
 const f=fixture(t);f.setup();const old=readFileSync(f.paths.audit);rmSync(f.paths.audit);writeFileSync(f.paths.audit,old);hold(f,'finish');
});
test('actual checkout changed between pre and finish HOLD',t=>{
 const f=fixture(t);f.setup();f.git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','different']);hold(f,'finish');
});
test('bootstrap capture failure is not rescued by successful upload output',t=>{
 const f=fixture(t);f.setup();assert.equal(f.env.SHADOW_BOOTSTRAP_OUTCOME,'success');f.env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME='failure';hold(f,'finish');
});
test('new shadow workflow isolation, ordering and exact transport env binding',()=>{
 const yaml=readFileSync(new URL('../../../.github/workflows/e2e-deep.yml',import.meta.url),'utf8');
 const job=yaml.slice(yaml.indexOf('  deep-tests-chromium:'),yaml.indexOf('  deep-lane-union-audit:'));
 function step(name){
  const anchor='      - name: '+name+'\n',start=job.indexOf(anchor);assert.ok(start>=0,name);const next=job.indexOf('\n      - name: ',start+anchor.length);return job.slice(start,next<0?job.length:next);
 }
 const start=step('Initialize Deep producer shadow'),pre=step('Pin sanitized Deep producer shadow members'),post=step('Verify Deep producer shadow receipt'),upload=step('Upload Deep producer shadow receipt');
 for(const b of [start,pre,post,upload]){
  assert.ok(b.includes('continue-on-error: true'));assert.ok(b.includes('timeout-minutes: 1'));assert.ok(b.includes('!cancelled()'));
  assert.ok(b.includes("(github.event_name == 'pull_request' || github.event_name == 'push')"));
  assert.ok(b.includes("needs.select-deep-lanes.outputs.scope == 'full'"));
 }
 assert.ok(start.includes('success()'));assert.ok(pre.includes('success()'));assert.ok(pre.includes("steps.deep_shadow_start.outcome == 'success'"));
 assert.ok(post.includes('always()'));assert.ok(post.includes('SHADOW_PRE_OUTCOME: ${{ steps.deep_shadow_prepare.outcome }}'));assert.ok(post.includes('SHADOW_START_OUTCOME: ${{ steps.deep_shadow_start.outcome }}'));
 for(const b of [pre,post])assert.ok(b.includes('SHADOW_BOOTSTRAP_CAPTURE_OUTCOME: ${{ steps.bootstrap_diagnostics.outcome }}'));
 for(const [kind,name] of Object.entries({bootstrap:'Upload bootstrap diagnostics',junit:'Upload JUnit report',results:'Upload lane Playwright JSON results',taxonomy:'Upload Deep E2E taxonomy',coverage:'Upload lane coverage manifest',audit:'Upload lane cancellation audit'})){
  const old=step(name),id='deep_upload_'+kind,k=kind.toUpperCase();
  assert.ok(old.includes('id: '+id));assert.ok(old.includes('uses: actions/upload-artifact@v4'));assert.ok(old.includes('if: always()'));
  for(const [env,expr] of [['OUTCOME','outcome'],['ID','outputs.artifact-id'],['DIGEST','outputs.artifact-digest']]){
   assert.ok(post.includes('SHADOW_'+k+'_'+env+': ${{ steps.'+id+'.'+expr+' }}'));
  }
 }
 assert.ok(job.indexOf('Setup Node.js')<job.indexOf('Initialize Deep producer shadow'));
 assert.ok(job.indexOf('Stage sanitized lane evidence')<job.indexOf('Pin sanitized Deep producer shadow members'));
 assert.ok(job.indexOf('Pin sanitized Deep producer shadow members')<job.indexOf('Upload bootstrap diagnostics'));
 assert.ok(job.indexOf('Fail job if tests failed')<job.indexOf('Remove isolated namespace'));
 assert.ok(job.indexOf('Remove isolated namespace')<job.indexOf('Verify Deep producer shadow receipt'));
 assert.ok(job.indexOf('Verify Deep producer shadow receipt')<job.indexOf('Upload Deep producer shadow receipt'));
 assert.ok(upload.includes("steps.deep_shadow_finish.outcome == 'success'")&&upload.includes("steps.deep_shadow_finish.outputs.receipt_ready == 'true'"));
 assert.ok(upload.includes('actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f # v6'));
 assert.ok(upload.includes('name: deep-producer-receipt-${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.lane }}'));
 assert.ok(upload.includes('overwrite: false')&&upload.includes('if-no-files-found: error'));
});
