import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {playwrightExpectedIdentities,junitTestCases} from './merge-deep-e2e-lanes.mjs';
const liveFile='diagnose.schema_dump.spec.ts';
const liveTitles=['DriftEventsLog_v2','Diagnostics_Reports','Schedules'].map(x=>`${liveFile}::@live-sp Targeted Schema Check for 400 Errors › Check fields for ${x}`);
const criticalFiles=['transport-assignments-save-reflects-in-today.spec.ts','transport-assignments-week-bulk-apply-reflects-in-today.spec.ts','exception-center.transport-missing-driver-flow.spec.ts','transport-course-users-update-reflects-in-transport-assignments.spec.ts'];
const fail=(code)=>{throw new Error(code)};
const safeCodes=new Set(['INVALID_PHASE','INVALID_INVENTORY','INVALID_PARTITION','UNEXPECTED_LIVE_INVENTORY','INVALID_CRITICAL_INVENTORY','INVALID_JUNIT','IDENTITY_MISMATCH','ZERO_EXECUTION','TEST_FAILURE','EVIDENCE_UNAVAILABLE']);
const exact=(a,b)=>a.size===b.size&&[...a].every(x=>b.has(x));
function inventory(report){
 if(!Array.isArray(report?.suites)||!Array.isArray(report?.errors)||report.errors.length)fail('INVALID_INVENTORY');
 let n=0;
 function visit(suites){for(const suite of suites){if(typeof suite.title!=='string')fail('INVALID_INVENTORY');for(const spec of suite.specs??[]){if(typeof spec.file!=='string'||typeof spec.title!=='string'||!Array.isArray(spec.tests)||!spec.tests.length)fail('INVALID_INVENTORY');for(const test of spec.tests){if((test.projectName??test.projectId)!=='chromium')fail('INVALID_INVENTORY');n++;}}visit(suite.suites??[]);}}
 visit(report.suites);
 const ids=playwrightExpectedIdentities(report), set=new Set(ids);
 if(!n||ids.length!==n||set.size!==ids.length)fail('INVALID_INVENTORY');
 return set;
}
export function verifyPlan({full,synthetic,live,critical}){
 const all=inventory(full), safe=inventory(synthetic), external=inventory(live), key=inventory(critical);
 if([...safe].some(x=>external.has(x))||!exact(all,new Set([...safe,...external])))fail('INVALID_PARTITION');
 if(!exact(external,new Set(liveTitles)))fail('UNEXPECTED_LIVE_INVENTORY');
 const fileOf=(x)=>x.slice(0,x.indexOf('::'));
 const keyFiles=new Set([...key].map(fileOf));
 if(!exact(keyFiles,new Set(criticalFiles))||[...key].some(x=>!safe.has(x))||!exact(key,new Set([...safe].filter(x=>criticalFiles.includes(fileOf(x))))))fail('INVALID_CRITICAL_INVENTORY');
 return {full:all.size,synthetic:safe.size,liveExcluded:external.size,critical:key.size};
}
// Emit only stable hashes of verified expected identities, known critical
// filenames, bounded line numbers and a finite classification. Never emit
// the XML title, error content, paths, trace, screenshots or data.
function safeFailureDetails(cases,xml){
 const bodies=[...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)];
 return cases.flatMap((c,i)=>{
  if(c.status!=='failed')return [];
  const criticalSpec=criticalFiles.find(f=>c.identity.startsWith(f+'::'))??null;
  const element=(bodies[i]?.[2]??'').match(/<(?:failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:failure|error)>)/);
  const error=element?element[1]+' '+(element[2]??''):'';
  const category=/TimeoutError|timed out|Timeout \d+ms exceeded/i.test(error)?'timeout':
    /Target page, context or browser has been closed|browser.*(?:closed|crashed)/i.test(error)?'browser_closed':
    /AssertionError|expect\(/i.test(error)?'assertion':'other';
  const escaped=criticalSpec?.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const line=escaped?Number(error.match(new RegExp(escaped+':(\\d{1,6}):\\d{1,6}'))?.[1]):NaN;
  return [{identitySha256:createHash('sha256').update(c.identity).digest('hex'),criticalSpec,category,
    criticalSpecLine:Number.isInteger(line)&&line>0&&line<=100000?line:null}];
 }).sort((a,b)=>a.identitySha256.localeCompare(b.identitySha256));
}
export function verifyExecution(expected,xml){
 const wanted=inventory(expected);
 if(typeof xml!=='string'||!/^\s*(?:<\?xml[^>]*\?>\s*)?<testsuites\b/.test(xml)||!/<\/testsuites>\s*$/.test(xml))fail('INVALID_JUNIT');
 const root=xml.match(/<testsuites\b([^>]+)>/)?.[1]??'';
 const attr=(key)=>{const v=root.match(new RegExp(`(?:^|\\s)${key}="(\\d+)"`))?.[1];return v===undefined?NaN:Number(v);};
 const cases=junitTestCases(xml), seen=new Set(cases.map(x=>x.identity));
 const counts={expected:wanted.size,reported:cases.length,passed:0,failed:0,skipped:0};
 for(const c of cases)counts[c.status]++;
 if((xml.match(/<testcase\b/g)??[]).length!==cases.length||attr('tests')!==cases.length||attr('failures')+attr('errors')!==counts.failed||attr('skipped')!==counts.skipped)fail('INVALID_JUNIT');
 if(seen.size!==cases.length||!exact(seen,wanted))fail('IDENTITY_MISMATCH');
 if(counts.failed) return {status:'fail',reason:'TEST_FAILURE',...counts,failureDetails:safeFailureDetails(cases,xml)};
 if(!counts.passed)return {status:'fail',reason:'ZERO_EXECUTION',...counts};
 return {status:counts.skipped?'pass_with_skips':'pass',...counts};
}
export function run(dir,phase){
 const read=(name)=>JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8'));
 if(!['plan','critical','broad'].includes(phase))fail('INVALID_PHASE');
 const plan=verifyPlan({full:read('full'),synthetic:read('synthetic'),live:read('live'),critical:read('critical')});
 if(phase==='plan')return {phase,status:'pass',...plan};
 const result=verifyExecution(read(phase==='critical'?'critical':'synthetic'),fs.readFileSync(path.join(dir,phase+'.xml'),'utf8'));
 return {phase,liveExcluded:plan.liveExcluded,...result};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 const meta={sourceHeadSha:/^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA??'')?process.env.GITHUB_SHA:null,runId:/^\d+$/.test(process.env.GITHUB_RUN_ID??'')?process.env.GITHUB_RUN_ID:null,attempt:/^\d+$/.test(process.env.GITHUB_RUN_ATTEMPT??'')?process.env.GITHUB_RUN_ATTEMPT:null};
 try{const result=run(process.argv[2],process.argv[3]);console.log(JSON.stringify({...meta,...result}));if(result.status==='fail')process.exitCode=1;}catch(error){console.log(JSON.stringify({...meta,status:'fail',reason:safeCodes.has(error?.message)?error.message:'EVIDENCE_UNAVAILABLE'}));process.exitCode=1;}
}
