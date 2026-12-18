import {createHash} from 'node:crypto';
export const KEY_FORMAT='sha256-deep-failure-v1';
export const dig=(group,v)=>createHash('sha256').update(group+'\0'+v).digest('hex');
export const failureKey=v=>dig(KEY_FORMAT,v);
export const hashString=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v)?v:null;
const n=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const numstr=v=>/^\d{1,22}$/.test(String(v))?String(v):null;
const enums=(v,list)=>list.includes(v)?v:'unknown';
const lanes=['app-a11y','fixture-memory','general','implementation-hot','sp-stub','transport-date-check'];
const outcomes=['success','failure','cancelled','skipped'];
const statuses=['pass','fail','not_run','unknown','available','unavailable'];
const features=['exception-center','accessibility','auth','users','transport','isp','dashboard','staff','nurse','agenda','schedules','reliability','unclassified'];
const causes=['missing-storage-state','auth-mode-mismatch','touch-target-size','unexpected-redirect','request-failure','console-error','page-error','fixture-missing','locator-not-found','timeout','assertion-mismatch','unclassified'];
const safeSteps=['none','Install Playwright (Chromium only)','Install Playwright system dependencies','Build application (preview mode)','Start preview server','Wait for preview server','Validate lane runtime contract','Run deep E2E tests (non-smoke)'];
const hashes=(v,group)=>Array.isArray(v)?v.filter(x=>typeof x==='string').map(x=>dig(group,x)):[];
const pickCounts=(o,fields)=>Object.fromEntries(fields.map(k=>[k,n(o?.[k])]));
export function sanitizeLaneTaxonomy(o) {
  if(!o||!Array.isArray(o.failures)||!Array.isArray(o.failureKeys)||o.failures.length!==o.failureKeys.length||o.failures.some((f,i)=>typeof f.failureKey!=='string'||f.failureKey!==o.failureKeys[i]||!features.includes(f.feature)||!causes.includes(f.cause)))throw Error('invalid taxonomy');
  const failures=o.failures.map(f=>({failureKey:failureKey(f.failureKey),feature:f.feature,cause:f.cause}));
  return {
    schemaVersion:n(o.schemaVersion),status:enums(o.status,statuses),failureKeyFormat:KEY_FORMAT,
    metadata:{lane:enums(o.metadata?.lane,lanes),headSha:sha(o.metadata?.headSha)},
    failed:n(o.failed),failures,failureKeys:failures.map(f=>f.failureKey),
  };
}
export function sanitizeCoverage(o,{union=false}={}) {
  if(!o||(!union&&(!Array.isArray(o.files)||!o.files.every(v=>typeof v==='string'))))throw Error('invalid coverage');
  return {
    ...pickCounts(o,['schemaVersion','allSpecCount',...(union?['ownedSpecCount','junitTestCount','expectedTestCount','expectedBootstrapRequestFailureCount','duplicateSpecCount','duplicateTestIdentityCount']:[])]),
    allSpecsDigest:hashString(o.allSpecsDigest)?o.allSpecsDigest:null,
    ...(union?{headSha:sha(o.headSha),runId:numstr(o.runId),lanes:o.lanes?.map(v=>enums(v,lanes))??[]}:
      {sourceHeadSha:sha(o.sourceHeadSha),lane:enums(o.lane,lanes),files:hashes(o.files,'deep-spec-v1')}),
  };
}
export function sanitizeAudit(o,mode) {
  if(!o||typeof o!=='object'||Array.isArray(o))throw Error('invalid audit');
  return mode==='integration'?{
    source_head_sha:sha(o.source_head_sha),checkout_sha:sha(o.checkout_sha),test_outcome:enums(o.test_outcome,outcomes),
  }:{
    lane:enums(o.lane,lanes),head_sha:sha(o.head_sha),checkout_sha:sha(o.checkout_sha),
    setup_failure_step:enums(o.setup_failure_step,safeSteps),cancellation_step:enums(o.cancellation_step,safeSteps),
    direct_cancellation:typeof o.direct_cancellation==='boolean'?o.direct_cancellation:null,
    deep_tests_outcome:enums(o.deep_tests_outcome,outcomes),
  };
}
const countsBy=(arr,k)=>Object.fromEntries([...new Set(arr.map(v=>v[k]))].map(v=>[v,arr.filter(x=>x[k]===v).length]));
function sanitizeEvidence(e) {
  const s=e?.summary;
  const ss=pickCounts(s,['count','evaluatedTests','retryAttempts','expected','executed','expectedTests','reportedTests','completedTests','skippedTests','missingTests','unexpectedTests','didNotRunTests','expectedSpecs','passedTests','failedTests','expectedLanes','verifiedLanes']);
  for(const k of ['normalLanes','abnormalLanes','missingLanes','failedLanes','unknownLanes']) if(Array.isArray(s?.[k])) ss[k]=s[k].map(v=>enums(v,lanes));
  if(Array.isArray(s?.testKeys)) ss.testKeys=hashes(s.testKeys,'deep-evidence-key-v1');
  if(s?.unit==='test')ss.unit='test';
  if(Object.hasOwn(s??{},'jobResult'))ss.jobResult=enums(s.jobResult,outcomes);
  if(Object.hasOwn(s??{},'junitResult'))ss.junitResult=enums(s.junitResult,statuses);
  if(Object.hasOwn(s??{},'sourceHeadSha'))ss.sourceHeadSha=sha(s.sourceHeadSha);
  if(Object.hasOwn(s??{},'checkoutSha'))ss.checkoutSha=sha(s.checkoutSha);
  return {status:enums(e?.status,statuses),summary:ss,missingSources:hashes(e?.missingSources,'deep-missing-source-v1')};
}
export function sanitizeUnion(o) {
  if(!o||!Array.isArray(o.failures)||!Array.isArray(o.failureKeys)||o.failures.length!==o.failureKeys.length||
    o.failures.some((v,i)=>!hashString(v.failureKey)||v.failureKey!==o.failureKeys[i]||!features.includes(v.feature)||!causes.includes(v.cause)))throw Error('invalid union failure keys');
  const failures=o.failures.map(v=>({failureKey:v.failureKey,feature:v.feature,cause:v.cause}));
  const out={schemaVersion:n(o.schemaVersion),status:enums(o.status,statuses),failed:n(o.failed),failureKeyFormat:KEY_FORMAT,failures,
    failureKeys:failures.map(v=>v.failureKey),featureClassifications:countsBy(failures,'feature'),causeClassifications:countsBy(failures,'cause'),
    metadata:{headSha:sha(o.metadata?.headSha),runId:numstr(o.metadata?.runId),lanes:o.metadata?.lanes?.map(v=>enums(v,lanes))??[]},
  };
  if(o.schemaVersion===3){
    Object.assign(out,{runId:numstr(o.runId),runAttempt:numstr(o.runAttempt),sourceSha:sha(o.sourceSha),checkoutSha:sha(o.checkoutSha),
      missingSources:hashes(o.missingSources,'deep-missing-source-v1')});
    out.formalEvidence=Object.fromEntries(['trueFlaky','didNotRun','integration','bootstrap'].map(k=>[k,sanitizeEvidence(o[k])]));
    Object.assign(out,out.formalEvidence);
  }
  return out;
}
