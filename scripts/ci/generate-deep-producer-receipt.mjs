/** Producer-side Deep shadow evidence, not a verdict or consumer authority.
 * Only hash existing sanitized single-file upload paths. Never parse their
 * contents, re-upload them, obtain API credentials, or change legacy outputs.
 * Accidental mixing protection, not hostile same-UID/PR or cryptographic proof.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const LANES=['app-a11y','fixture-memory','sp-stub','transport-date-check','implementation-hot','general'];
const KINDS=['bootstrap','junit','results','taxonomy','coverage','audit'];
const MAX_MEMBER=256*1024; // previously validated consumer subset; oversize HOLD only
const MAX_META=64*1024;
const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK,O_WRONLY,O_CREAT,O_EXCL,O_APPEND}=fs.constants;
const SHA=/^[0-9a-f]{64}$/, COMMIT=/^[0-9a-f]{40}$/, POS=/^[1-9][0-9]{0,31}$/;
const digest=b=>createHash('sha256').update(b).digest('hex');
const canonical=o=>Buffer.from(JSON.stringify(o),'utf8');
const ok=(condition,code)=>{if(!condition)throw new Hold(code)};
class Hold extends Error {}
const equals=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const absolute=p=>typeof p==='string'&&path.isAbsolute(p)&&path.normalize(p)===p&&p!==path.parse(p).root;
const inside=(a,b)=>a===b||a.startsWith(b+path.sep);
const statKey=s=>[s.dev,s.ino,s.size,s.mode,s.nlink,s.uid,s.mtimeNs,s.ctimeNs].map(String);

function route(env){
 const event=env.SHADOW_EVENT,scope=env.SHADOW_SCOPE,lane=env.SHADOW_LANE,suffix=env.SHADOW_SUFFIX;
 ok(event===env.GITHUB_EVENT_NAME&&['pull_request','push','schedule','workflow_dispatch'].includes(event),'ROUTE_EVENT');
 ok(['full','light','manual-single'].includes(scope)&&LANES.includes(lane)&&suffix===lane,'ROUTE_LANE');
 let matrix;try{matrix=JSON.parse(env.SHADOW_MATRIX)}catch{throw new Hold('ROUTE_MATRIX')}
 ok(matrix&&typeof matrix==='object'&&!Array.isArray(matrix)&&Object.keys(matrix).length===1&&
    Array.isArray(matrix.include)&&JSON.stringify(matrix)===env.SHADOW_MATRIX,'ROUTE_MATRIX');
 const selected=matrix.include.map(x=>{
  ok(x&&typeof x==='object'&&LANES.includes(x.lane)&&x.artifact_suffix===x.lane,'ROUTE_MATRIX');
  return x.lane;
 });
 const expected=scope==='full'?LANES:['transport-date-check'];
 ok(selected.length===expected.length&&new Set(selected).size===expected.length&&expected.every(x=>selected.includes(x))&&selected.includes(lane),'ROUTE_MATRIX');
 if(event==='pull_request'||event==='push'){ok(scope==='full','ROUTE_SCOPE');return true}
 ok(event==='schedule'&&['light','full'].includes(scope)||event==='workflow_dispatch'&&['manual-single','full'].includes(scope),'ROUTE_SCOPE');
 return false;
}
function statAt(p,allowMissing=false){
 // Refuse symlinks at all existing ancestors, permitting future directories
 // only for the initial absence check. No recursive directory traversal.
 ok(absolute(p),'PATH_INVALID');
 const root=path.parse(p).root,parts=p.slice(root.length).split(path.sep);
 let cur=root,last;
 for(let i=0;i<parts.length;i++){
  cur=path.join(cur,parts[i]);
  try{last=fs.lstatSync(cur,{bigint:true})}catch(e){if(allowMissing&&e.code==='ENOENT')return null;throw new Hold('PATH_UNAVAILABLE')}
  ok(!last.isSymbolicLink(),'PATH_SYMLINK');
  if(i<parts.length-1)ok(last.isDirectory(),'PATH_ANCESTOR');
 }
 return last;
}
function ownerDir(p,privateMode=false){
 const s=statAt(p);ok(s.isDirectory()&&s.uid===BigInt(process.getuid()),'DIRECTORY_INVALID');
 if(privateMode)ok((s.mode&0o777n)===0o700n,'DIRECTORY_MODE');
 return {dev:String(s.dev),ino:String(s.ino)};
}
function checkout(workspace){
 const p=spawnSync('git',['rev-parse','--verify','HEAD'],{
  cwd:workspace,encoding:'utf8',timeout:10000,maxBuffer:1024,shell:false,
  env:{PATH:process.env.PATH,HOME:workspace,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'},
 });
 ok(!p.error&&p.status===0&&COMMIT.test(p.stdout?.trim()??''),'CHECKOUT_UNVERIFIED');
 return p.stdout.trim();
}
function identity(env){
 const run=env.GITHUB_RUN_ID,attempt=env.GITHUB_RUN_ATTEMPT,lane=env.SHADOW_LANE,
  workspace=env.GITHUB_WORKSPACE,runner=env.RUNNER_TEMP,sourceHeadSha=env.SOURCE_HEAD_SHA;
 ok(env.GITHUB_REPOSITORY==='yasutakesougo/audit-management-system-mvp'&&POS.test(run??'')&&POS.test(attempt??'')&&COMMIT.test(sourceHeadSha??''),'IDENTITY_INVALID');
 ok(absolute(workspace)&&absolute(runner)&&!inside(workspace,runner)&&!inside(runner,workspace),'ROOTS_INVALID');
 const workspaceId=ownerDir(workspace),runnerId=ownerDir(runner),checkoutSha=checkout(workspace);
 ok(checkoutSha===sourceHeadSha,'CHECKOUT_MISMATCH');
 return {context:{repository:env.GITHUB_REPOSITORY,event:env.SHADOW_EVENT,scope:env.SHADOW_SCOPE,run,attempt,lane,sourceHeadSha,checkoutSha},
  workspace,runner,workspaceId,runnerId,dir:path.join(runner,'deep-producer-shadow-'+run+'-'+attempt+'-'+lane)};
}
function expected(i){
 const {run,attempt,lane}=i.context,suffix=run+'-'+lane;
 const row=(kind,name,basename,root,subdir)=>({kind,artifactName:name,basename,canonicalPath:name+'/'+basename,file:path.join(root,subdir,basename)});
 return [
  row('bootstrap','e2e-bootstrap-diagnostics-'+suffix+'-'+attempt,'bootstrap-diagnostics.json',i.workspace,'reports/e2e-bootstrap'),
  row('junit','junit-e2e-deep-'+suffix,'junit-e2e-deep-'+suffix+'.xml',i.runner,'deep-safe'),
  row('results','results-json-deep-'+suffix,'results.json',i.runner,'deep-safe'),
  row('taxonomy','taxonomy-deep-'+suffix,'deep-e2e-taxonomy-'+suffix+'.json',i.runner,'deep-safe'),
  row('coverage','coverage-deep-'+suffix,'deep-e2e-coverage-'+suffix+'.json',i.runner,'deep-safe'),
  row('audit','cancel-audit-deep-'+suffix,'deep-cancel-audit.json',i.runner,'deep-safe'),
 ];
}
function readBound(p,max,retain=false){
 const initial=statAt(p);
 ok(initial.isFile()&&initial.nlink===1n&&initial.uid===BigInt(process.getuid())&&initial.size>=0n&&initial.size<=BigInt(max),'MEMBER_TYPE_OR_SIZE');
 const fd=fs.openSync(p,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
 try{
  const opened=fs.fstatSync(fd,{bigint:true});ok(opened.isFile()&&equals(statKey(initial),statKey(opened)),'MEMBER_CHANGED');
  const h=createHash('sha256'),buf=Buffer.alloc(64*1024),chunks=[];let total=0;
  while(true){const n=fs.readSync(fd,buf,0,buf.length,null);if(n===0)break;total+=n;ok(total<=max,'MEMBER_SIZE');h.update(buf.subarray(0,n));if(retain)chunks.push(Buffer.from(buf.subarray(0,n)))}
  const after=fs.fstatSync(fd,{bigint:true}),current=statAt(p);
  ok(total===Number(opened.size)&&equals(statKey(opened),statKey(after))&&equals(statKey(after),statKey(current)),'MEMBER_CHANGED');
  return {sha256:h.digest('hex'),bytes:total,stat:statKey(opened),...(retain?{data:Buffer.concat(chunks)}:{})};
 }finally{fs.closeSync(fd)}
}
function snapshot(i){
 const rows=expected(i).map(({file,...d})=>({...d,...readBound(file,MAX_MEMBER)}));
 ok(new Set(rows.map(r=>r.stat.slice(0,2).join(':'))).size===KINDS.length,'MEMBER_DUPLICATE');
 return rows;
}
function writeExclusive(p,bytes){
 const fd=fs.openSync(p,O_CREAT|O_EXCL|O_NOFOLLOW|O_WRONLY,0o400);
 try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}
function output(env,key,value){
 const p=env.GITHUB_OUTPUT,s=statAt(p);
 ok(s.isFile()&&s.uid===BigInt(process.getuid())&&s.nlink===1n,'OUTPUT_INVALID');
 const fd=fs.openSync(p,O_WRONLY|O_APPEND|O_NOFOLLOW);
 try{const current=fs.fstatSync(fd,{bigint:true});ok(current.dev===s.dev&&current.ino===s.ino&&current.isFile(),'OUTPUT_INVALID');fs.writeSync(fd,key+'='+value+'\n')}finally{fs.closeSync(fd)}
}
function startRecord(i){
 return {context:i.context,workspaceId:i.workspaceId,runnerId:i.runnerId,stateId:ownerDir(i.dir,true)};
}
function verifyStart(i,env){
 ok(env.SHADOW_START_OUTCOME==='success'&&SHA.test(env.SHADOW_START_SHA??''),'START_NOT_PROVEN');
 const expected=canonical(startRecord(i)),r=readBound(path.join(i.dir,'start.json'),MAX_META,true);
 ok(r.sha256===env.SHADOW_START_SHA&&r.data.equals(expected),'START_MISMATCH');
}
function uploadEntries(rows,env){
 const entries=rows.map(({kind,artifactName,basename,canonicalPath,sha256,bytes})=>{
  const k='SHADOW_'+kind.toUpperCase()+'_',outcome=env[k+'OUTCOME'],artifactId=env[k+'ID'],archiveSha256=env[k+'DIGEST'];
  ok(outcome==='success'&&POS.test(artifactId??'')&&SHA.test(archiveSha256??'')&&archiveSha256!==sha256,'UPLOAD_NOT_PROVEN');
  return {kind,artifactName,basename,path:canonicalPath,artifactId,archiveSha256,memberSha256:sha256,bytes,uploadOutcome:outcome};
 });
 ok(new Set(entries.map(x=>x.artifactId)).size===KINDS.length,'UPLOAD_DUPLICATE_ID');
 return entries;
}
export function runPhase(phase,env){
 try{
  ok(['start','prepare','finish'].includes(phase),'PHASE_INVALID');
  if(!route(env))return {status:'NOT_APPLICABLE'};
  // Avoid even looking up files when preconditions from this attempt failed.
  if(phase!=='start')ok(env.SHADOW_START_OUTCOME==='success'&&SHA.test(env.SHADOW_START_SHA??''),'START_NOT_PROVEN');
  if(phase==='finish')ok(env.SHADOW_PRE_OUTCOME==='success'&&SHA.test(env.SHADOW_PRE_SHA??''),'PRE_NOT_PROVEN');
  const i=identity(env);
  if(phase==='start'){
   // Current job must begin without any of the six exact upload sources.
   for(const {file} of expected(i))ok(statAt(file,true)===null,'STAGE_PREEXISTING');
   fs.mkdirSync(i.dir,{mode:0o700});
   const marker=canonical(startRecord(i));writeExclusive(path.join(i.dir,'start.json'),marker);
   output(env,'start_sha256',digest(marker));return {status:'READY'};
  }
  verifyStart(i,env);
  ok(env.SHADOW_BOOTSTRAP_CAPTURE_OUTCOME==='success','BOOTSTRAP_NOT_PROVEN');
  const rows=snapshot(i);
  const pre=canonical({context:i.context,startSha256:env.SHADOW_START_SHA,rows});
  if(phase==='prepare'){
   writeExclusive(path.join(i.dir,'pre.json'),pre);
   output(env,'snapshot_sha256',digest(pre));return {status:'READY'};
  }
  const previous=readBound(path.join(i.dir,'pre.json'),MAX_META,true);
  ok(previous.sha256===env.SHADOW_PRE_SHA&&previous.data.equals(pre),'PRE_POST_MISMATCH');
  const entries=uploadEntries(rows,env);
  ok(['success','failure','skipped','cancelled'].includes(env.SHADOW_TEST_OUTCOME),'TEST_OUTCOME_UNKNOWN');
  const receiptName='deep-producer-receipt-'+i.context.run+'-'+i.context.attempt+'-'+i.context.lane;
  const receipt=canonical({schema:'deep-producer-receipt-v1',...i.context,receiptName,testOutcome:env.SHADOW_TEST_OUTCOME,entries});
  // Publish one complete local receipt name with no overwrite. An uncompleted
  // temp file cannot match the upload path, and missing output suppresses upload.
  const pending=path.join(i.dir,'receipt.pending'),target=path.join(i.dir,'producer-receipt.json');
  ok(statAt(target,true)===null,'RECEIPT_PREEXISTING');
  writeExclusive(pending,receipt);
  fs.linkSync(pending,target);fs.unlinkSync(pending);
  output(env,'receipt_ready','true');
  return {status:'READY'};
 }catch(e){
  // Only fixed model codes; never return a filesystem error, path or raw bytes.
  return {status:'HOLD',code:e instanceof Hold?e.message:'SHADOW_IO_OR_INPUT'};
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=runPhase(process.argv[2],process.env);
 console.log('Deep producer shadow '+r.status+(r.code?' '+r.code:''));
 process.exitCode=r.status==='HOLD'?2:0;
}
