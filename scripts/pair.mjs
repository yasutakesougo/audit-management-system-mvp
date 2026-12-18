import { readFileSync, writeFileSync } from 'node:fs';
function ok(v){if(!v)throw new Error('check');}
function read(p){return JSON.parse(readFileSync(p,'utf8'));}
function key(e){return JSON.stringify([e.project,e.file,e.titles]);}
function inventory(report){
  const m=new Map();
  function visit(s,titles){
    for(const spec of s.specs??[]) for(const t of spec.tests??[]){
      const e={project:t.projectName,file:spec.file,titles:[...titles,spec.title],line:spec.line,status:t.status};
      ok(typeof e.project==='string'&&e.project&&typeof e.file==='string'&&e.file&&e.titles.every(x=>typeof x==='string'));
      ok(!m.has(key(e)));m.set(key(e),e);
    }
    for(const child of s.suites??[]) visit(child,[...titles,child.title]);
  }
  ok(Array.isArray(report.suites)&&!(report.errors??[]).length);
  for(const s of report.suites)visit(s,[]);
  ok(m.size>0);return m;
}
function exact(plan,m){ok(plan.length===m.size&&plan.every(e=>m.has(key(e))));}
function validated(plan,p){
  const report=read(p),m=inventory(report);exact(plan,m);
  const counts={expected:0,unexpected:0,flaky:0,skipped:0};
  for(const e of m.values()){ok(Object.hasOwn(counts,e.status));counts[e.status]++;}
  ok(Object.keys(counts).every(k=>report.stats?.[k]===counts[k]));
  ok(counts.expected+counts.unexpected+counts.flaky>0);
  return {m,counts};
}
function live(e){return /(?:^|\/)diagnose\.schema_dump\.spec\.ts$/i.test(e.file)||e.titles.some(x=>/@live-sp\b/i.test(x));}
const [mode,...args]=process.argv.slice(2);
try{
 if(mode==='plan'){
   const a=inventory(read(args[0])),b=inventory(read(args[1]));
   const plan=[],locators=[];let excludedLive=0,notShared=0,unselectable=0,alreadyCompared=0;
   const supplemental=args[4]==='6';
   for(const [k,e] of a){
     if(live(e)|| (b.has(k)&&live(b.get(k)))) {excludedLive++;continue;}
     if(!b.has(k)){notShared++;continue;}
     const invalidTitle=e.titles.some(t=>t.trim()!==t||/[\r\n›>]/.test(t)||!t);
     if(!/^[a-zA-Z0-9_-]+$/.test(e.project)||!/^[a-zA-Z0-9_./-]+$/.test(e.file)){unselectable++;continue;}
     if(supplemental){
       if(!invalidTitle){alreadyCompared++;continue;}
       ok(e.project==='chromium'&&Number.isInteger(e.line)&&e.line>0&&b.get(k).line===e.line);
       const file=e.file.replace(/[.]/g,'\\.');
       locators.push('(?:^|/)'+file+'$:'+e.line);
     } else if(invalidTitle){unselectable++;continue;}
     plan.push(e);
   }
   const sizes = {1:94,2:89,3:93,4:88,5:92,6:91,7:97,8:84};
   ok(Object.hasOwn(sizes,args[4])&&a.size===sizes[args[4]]&&plan.length>0);
   if(supplemental)ok(plan.length===4&&alreadyCompared===87&&new Set(locators).size===4);
   writeFileSync(args[2],JSON.stringify(plan),{mode:0o600});
   writeFileSync(args[3],(supplemental?locators:plan.map(e=>['['+e.project+']',e.file,...e.titles].join(' › '))).join('\n')+'\n',{mode:0o600});
   console.log('PAIR_PLAN '+JSON.stringify({selected:a.size,paired:plan.length,excludedLive,notShared,unselectable,alreadyCompared}));
 }else if(mode==='check'){exact(read(args[0]),inventory(read(args[1])));}
 else if(mode==='verify'){
   const {counts}=validated(read(args[0]),args[1]);
   ok(args[2]===(counts.unexpected===0?'0':'1'));
 }else if(mode==='compare'){
   const plan=read(args[0]),a=validated(plan,args[1]),b=validated(plan,args[2]);
   let bothFail=0,candidateOnly=0,baselineOnly=0,indeterminate=0;
   for(const [k,e] of a.m){
     const r=b.m.get(k).status;
     if(!['expected','unexpected'].includes(e.status)||!['expected','unexpected'].includes(r)){indeterminate++;continue;}
     if(e.status==='unexpected'&&r==='unexpected')bothFail++;
     else if(r==='unexpected')candidateOnly++;
     else if(e.status==='unexpected')baselineOnly++;
   }
   console.log('PAIR_RESULT '+JSON.stringify({paired:plan.length,baseline:a.counts,candidate:b.counts,bothFail,candidateOnly,baselineOnly,indeterminate}));
 }else ok(false);
}catch{console.error('PAIR_STOP_'+(mode??'unknown').toUpperCase());process.exit(1);}
