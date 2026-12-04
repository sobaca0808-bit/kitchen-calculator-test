import {join,resolve} from 'node:path';
import {readFileSync,writeFileSync,existsSync,cpSync,readdirSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {digest,need} from './store.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
export function provision(s,c,source=join(root,'client-template')){
  const target=join(c.dir,'client'),temp=mkdtempSync(join(c.dir,'.client-')),old=temp+'-old';
  need(existsSync(join(source,'workspace.json')),409,'NO_CLIENT_TEMPLATE');
  try{
    cpSync(source,temp,{recursive:true});const trust={schema:1,environment:s.environment,product:'kitchen-bureau',api:c.apiOrigin,keys:s.trust(),channel:c.environment==='production'?'stable':'test'};
    writeFileSync(join(temp,'trust.json'),JSON.stringify(trust));const files=readdirSync(temp,{recursive:true,withFileTypes:true}).filter(x=>x.isFile()).map(x=>resolve(x.parentPath,x.name).slice(resolve(temp).length+1).replaceAll('\\','/')).filter(x=>x!=='sw.js').sort();
    const version=digest(files.map(x=>digest(readFileSync(join(temp,x)))).join('')).slice(0,20);
    const worker=readFileSync(join(root,'sdk','sw-template.js'),'utf8').replace('__REVISION__',JSON.stringify(version)).replace('__FILES__',JSON.stringify(files));
    writeFileSync(join(temp,'sw.js'),worker);
    if(existsSync(target))renameSync(target,old);
    try{renameSync(temp,target)}catch(e){if(existsSync(old))renameSync(old,target);throw e}
    rmSync(old,{recursive:true,force:true});return target;
  }finally{rmSync(temp,{recursive:true,force:true})}
}
