import {createHash} from 'node:crypto';
import {junitTestCases,playwrightExpectedIdentities} from './merge-deep-e2e-lanes.mjs';
// An identical transform on the expected inventory and actual data preserves membership and multiplicity.
export const identity = str => createHash('sha256').update('deep-test-identity-v1\0').update(str).digest('hex');
export function auditInputs(inventory,xml) {
  if (!Array.isArray(inventory?.suites) || typeof xml!=='string' || !/<testsuites?\b/.test(xml)) throw Error('invalid evidence');
  return {
    expected:playwrightExpectedIdentities(inventory).map(identity),
    actual:junitTestCases(xml).map(c=>({id:identity(c.identity),status:c.status})),
  };
}
export function retryEvidence(results) {
  if (!Array.isArray(results)) throw Error('invalid attempts');
  const allowed=new Set(['passed','failed','timedOut','interrupted','skipped']);
  return results.map(r=>{
    if (!Number.isSafeInteger(r?.retry)||r.retry<0||!allowed.has(r.status)) throw Error('invalid attempt');
    return {retry:r.retry,status:r.status};
  });
}
