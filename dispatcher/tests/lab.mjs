import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {run,defaults} from '../engine/manager.mjs';
import {stop,command} from '../engine/process.mjs';
import {fs,path,unpack,atomic,profile,space} from '../engine/files.mjs';
import {inspect} from '../engine/database.mjs';
import {fileURLToPath} from 'node:url';
const [v1,v2]=['restovector-core-0.1.0.zip','restovector-stock-0.2.0.zip'].map(n=>fileURLToPath(new URL('./packages/'+n,import.meta.url)));
test('laboratory, real ZIP files and local SQLite',{timeout:120000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'СМ Лаборатория '));let c;
 const op=(k,a)=>run(root,k,a);
 try{
 const net=await import('node:net');const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 c={...defaults(root),origin:'http://127.0.0.1:'+port};
 await op('settings',c);assert.equal(unpack(v2),'0.2.0');assert.throws(()=>space(root,Number.MAX_SAFE_INTEGER));
 const bad=path.join(root,'bad.zip');fs.writeFileSync(bad,'not a valid update');await assert.rejects(op('install',{zip:bad}));
 await op('install',{zip:v1,confirmFresh:true});c=(await op('inspect')).config;assert.equal(c.version,'0.1.0');
 await op('start');await op('stop');
 // First installation is unconfigured. Populate it using the product's official demo procedure.
 execFileSync(process.execPath,[path.join(c.program,profile.entry),'demo'],{env:{...process.env,RV_DATA:c.data,RV_BACKUPS:c.backups}});
 const identity=inspect(path.join(c.data,'core.sqlite')).identity;
 await op('start');const manual=(await op('backup')).dir;await op('update',{zip:v2});
 let s=await op('inspect');assert.equal(s.health,'0.2.0');assert.equal(s.schema,2);assert.equal(s.config.origin,c.origin);
 assert.equal(inspect(path.join(c.data,'core.sqlite')).identity,identity);
 await assert.rejects(op('update',{zip:v1}));
 await op('restart');await op('restore',{from:manual});s=await op('inspect');assert.equal(s.health,'0.1.0');assert.equal(s.schema,1);
 await op('stop');const foreign=net.createServer();await new Promise(r=>foreign.listen(port,'127.0.0.1',r));await assert.rejects(op('start'));await assert.rejects(op('stop'));assert(foreign.listening);await new Promise(r=>foreign.close(r));
 const discovered=await op('discover');assert.equal(discovered.databases.find(d=>d.path===c.data).staff,4);
 // Simulate migration failure in the old schema using only disposable test data.
 const {DatabaseSync}=await import('node:sqlite');const f=path.join(c.data,'core.sqlite');const db=new DatabaseSync(f);db.exec('CREATE TABLE stock_products(dummy TEXT)');db.close();
 await op('start');await assert.rejects(op('update',{zip:v2}));assert.equal((await op('inspect')).health,'0.1.0');assert.equal(inspect(f).identity,identity);
 await op('stop');
 }finally{if(c)await stop(root,c).catch(()=>{});fs.rmSync(root,{force:true,recursive:true});}
});
