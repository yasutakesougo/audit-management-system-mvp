import { identity, retryEvidence } from './deep-evidence.mjs';
import { junitTestCases } from './merge-deep-e2e-lanes.mjs';
const testStates=new Set(['expected','unexpected','flaky','skipped']);
const caseName='case';
export function sanitizeJUnit(xml) {
  if(typeof xml!=='string'||!/<testsuites?\b/.test(xml))throw Error('invalid JUnit');
  const cases=junitTestCases(xml);
  return '<testsuite>'+cases.map(c=>{
    const status=c.status==='skipped'?'<skipped/>':c.status==='failed'?'<failure/>':'';
    return '<testcase classname="'+identity(c.identity)+'" name="'+caseName+'">'+status+'</testcase>';
  }).join('')+'</testsuite>';
}
export function sanitizePlaywright(report,mode) {
  if(!Array.isArray(report?.suites)||!['inventory','result'].includes(mode))throw Error('invalid Playwright evidence');
  const specs=[];
  function visit(suites, ancestors=[]) {
    for(const suite of suites) {
      if(typeof suite.title!=='string')throw Error('invalid title');
      const groups=suite.title===suite.file?ancestors:[...ancestors,suite.title].filter(Boolean);
      for(const spec of suite.specs??[]) {
        if(typeof spec.file!=='string'||typeof spec.title!=='string')throw Error('invalid spec');
        const file=identity(spec.file+'::'+[...groups,spec.title].filter(Boolean).join(' › '));
        const tests=(spec.tests??[]).map(t=>{
          const projectName=(t.projectName??t.projectId)==='chromium'?'chromium':'other';
          if(mode==='inventory')return {projectName};
          if(!testStates.has(t.status))throw Error('invalid result status');
          return {projectName,status:t.status,results:retryEvidence(t.results??[])};
        });
        specs.push({file,title:caseName,tests});
      }
      visit(suite.suites??[],groups);
    }
  }
  visit(report.suites);
  return {suites:[{title:'',file:'',specs}]};
}
