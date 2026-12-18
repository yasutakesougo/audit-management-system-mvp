import fs from 'node:fs';
import path from 'node:path';
import {sanitizeJUnit,sanitizePlaywright} from './deep-transport.mjs';
import {sanitizeAudit,sanitizeCoverage,sanitizeLaneTaxonomy,sanitizeUnion} from './deep-safe-schema.mjs';
const actions={
  junit:sanitizeJUnit,
  result:x=>sanitizePlaywright(JSON.parse(x),'result'),
  inventory:x=>sanitizePlaywright(JSON.parse(x),'inventory'),
  taxonomy:x=>sanitizeLaneTaxonomy(JSON.parse(x)),
  coverage:x=>sanitizeCoverage(JSON.parse(x)),
  union:x=>sanitizeUnion(JSON.parse(x)),
  'union-coverage':x=>sanitizeCoverage(JSON.parse(x),{union:true}),
  'lane-audit':x=>sanitizeAudit(JSON.parse(x),'lane'),
  'integration-audit':x=>sanitizeAudit(JSON.parse(x),'integration'),
};
try{
  const [kind,src,dest,...extra]=process.argv.slice(2);
  if(extra.length||!Object.hasOwn(actions,kind)||!src||!dest||path.resolve(src)===path.resolve(dest))throw Error();
  const inStat=fs.lstatSync(src,{throwIfNoEntry:false});
  if(!inStat||!inStat.isFile())throw Error();
  const result=actions[kind](fs.readFileSync(src,'utf8'));
  fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
  fs.writeFileSync(dest,(typeof result==='string'?result:JSON.stringify(result))+'\n',{flag:'wx',mode:0o600});
}catch{
  console.error('DEEP_SAFE_EVIDENCE_UNAVAILABLE');
  process.exitCode=1;
}
