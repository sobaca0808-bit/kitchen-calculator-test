import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readFileSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,sign,createHmac} from 'node:crypto';
import {TOTP} from 'otpauth';
import {openStore,DAY,uid,secret,digest} from '../store.mjs';
import {addAdmin,command,login,view} from '../admin.mjs';
import {backup,restore} from '../backup.mjs';
import {signedClaims,checkPermit} from '../sdk/license.mjs';
import {restaurantAdapter,restaurantHttp} from '../restaurant.mjs';
import {deliver} from '../delivery.mjs';
import {listeners} from '../server.mjs';
function fixture(t,product='kitchen-bureau'){
  let time=Date.now();const dir=mkdtempSync(join(tmpdir(),'sm-test-')),s=openStore(dir,'test',{create:true,clock:()=>time}),user=s.owner('Тест');
  const license=s.issue(user.id,product);writeFileSync(join(dir,'config.json'),JSON.stringify({environment:'test'}));t.after(()=>{s.db.close();rmSync(dir,{recursive:true,force:true})});
  const trust={schema:1,environment:'test',product,keys:s.trust()};
  return {dir,s,user,license,product,trust,clock:()=>time,advance:ms=>time+=ms};
}
function installation(f){
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),{x,y}=pair.publicKey.export({format:'jwk'}),key={kty:'EC',crv:'P-256',x,y};let device='';
  function body(action,data={},s=f.s){const {id,nonce}=s.challenge(),msg=JSON.stringify([1,'test',action,f.product,device,id,nonce,data]);
    return {key,id,device,product:f.product,data,signature:sign('sha256',Buffer.from(msg),{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')}}
  function call(action,data,s=f.s){const r=s.client(action,body(action,data,s));if(r.device)device=r.device;return r}
  return {body,call,activate:()=>call('activate',{code:f.user.code}),binding:()=>({id:device,thumb:digest(JSON.stringify(key))}),privateKey:pair.privateKey};
}
function staff(s){const password=secret(),auth=addAdmin(s,'admin',password,'owner'),user=s.first('select id,role from admins');return {password,auth,user,cmd:(action,payload)=>command(s,user,{action,payload,reason:'проверка',password,requestId:uid()})}}
test('trial starts on first activation; repeat does not reset, replay and other devices denied',async t=>{
  const f=fixture(t),a=installation(f);f.advance(DAY);const first=a.activate(),c=await checkPermit(first.permit,f.trust,a.binding(),f.clock(),0);
  assert.equal(c.expires_at,c.issued_at+30*DAY);assert.equal(c.offline_until,c.issued_at+7*DAY);
  f.advance(DAY);assert.equal((await signedClaims(a.activate().permit,f.trust,'permit')).activated_at,c.activated_at);
  const p=a.body('refresh');f.s.client('refresh',p);assert.throws(()=>f.s.client('refresh',p),/CHALLENGE/);
  assert.throws(()=>installation(f).activate(),/DEVICE_LIMIT/);await assert.rejects(checkPermit(first.permit,f.trust,{...a.binding(),id:uid()},f.clock(),0));
  await assert.rejects(checkPermit(first.permit,f.trust,a.binding(),c.offline_until,0));await assert.rejects(checkPermit(first.permit,f.trust,a.binding(),c.issued_at,c.issued_at+DAY));
  for(const change of [{product:'other'},{environment:'production'}])await assert.rejects(signedClaims(first.permit,{...f.trust,...change},'permit'));
  await assert.rejects(signedClaims(first.permit.replace(/\..+$/,'.AA'),f.trust,'permit'));
});
test('revocation, expiry, extension, transfer and immutable plan versions',async t=>{
  const f=fixture(t),a=installation(f),admin=staff(f.s),first=a.activate();f.s.plan(f.product,{trialDays:2,offlineDays:1,features:['other'],devices:5});
  const change=(operation,days)=>admin.cmd('licenses',{ids:[f.license],operation,days});
  change('suspend');assert.throws(()=>a.call('refresh'),/SUSPENDED/);change('resume');f.advance(31*DAY);assert.throws(()=>a.call('refresh'),/EXPIRED/);change('extend',5);
  admin.cmd('detach',{device:first.device});assert.throws(()=>a.call('refresh'),/DEVICE/);const other=installation(f),c=await signedClaims(other.activate().permit,f.trust,'permit');assert.deepEqual(c.features,['work']);assert.equal(c.expires_at,f.clock()+5*DAY);
  change('revoke');assert.throws(()=>other.call('refresh'),/REVOKED/);assert.throws(()=>change('resume'),/TRANSITION/);
});
test('restore to a clean host retains device and signing keys, refuses corrupt archive, foreign environment and overwrite',async t=>{
  const f=fixture(t),a=installation(f),old=a.activate();const first=secret(),second=secret(),dest=backup(f.s,join(f.dir,'backups'),first,second);
  const target=join(f.dir,'moved');restore(dest,target,'test',first,second);const moved=openStore(target,'test',{clock:f.clock});
  try{const r=a.call('refresh',{},moved);assert.equal(r.device,old.device);await checkPermit(r.permit,f.trust,a.binding(),f.clock(),0);
    moved.rotate();const p=a.call('refresh',{},moved);await assert.rejects(signedClaims(p.permit,f.trust,'permit'));const trust={...f.trust,keys:moved.trust()};await signedClaims(old.permit,trust,'permit');await signedClaims(p.permit,trust,'permit');
  }finally{moved.db.close()}
  assert.throws(()=>restore(dest,target,'test',first,second));assert.throws(()=>restore(dest,target+'2','production',first,second));const file=join(dest,'database.sm'),b=readFileSync(file);b[b.length-1]^=1;writeFileSync(file,b);assert.throws(()=>restore(dest,target+'2','test',first,second));
});
test('MFA, recovery, transaction rollback, read permissions and product publishing gate',t=>{
  const f=fixture(t),a=staff(f.s),code=new TOTP({secret:a.auth.otp}).generate({timestamp:f.clock()});
  login(f.s,{name:'admin',password:a.password,otp:code});assert.throws(()=>login(f.s,{name:'admin',password:a.password,otp:code}),/LOGIN/);
  login(f.s,{name:'admin',password:a.password,otp:a.auth.recovery[0]});assert.throws(()=>login(f.s,{name:'admin',password:a.password,otp:a.auth.recovery[0]}),/LOGIN/);
  assert.throws(()=>view(f.s,'finance',{role:'support'}),/ROLE/);assert.throws(()=>command(f.s,{role:'auditor'},{}),/ROLE/);
  assert.throws(()=>a.cmd('licenses',{ids:[f.license,uid()],operation:'suspend'}));assert.equal(f.s.first('select status from licenses').status,'created');
  a.cmd('product',{id:'demo',name:'Демо',kind:'single'});a.cmd('plan',{product:'demo',features:['work'],devices:1,trialDays:3,offlineDays:1});assert.throws(()=>a.cmd('publish',{product:'demo'}),/TEST_REQUIRED/);
  a.cmd('issue',{product:'demo',owner:f.user.id,kind:'test',end:f.clock()+DAY});installation({...f,product:'demo'}).activate();a.cmd('publish',{product:'demo'});
  assert.equal(f.s.first("select status from products where id='demo'").status,'published');assert.throws(()=>f.s.run('delete from audit'),/immutable/);
  assert.equal(view(f.s,'licenses',a.user,{q:"' OR 1=1 --"}).length,0);
});
test('restaurant LAN clients share a permit, branch, roles, seat limits and bounded completion',async t=>{
  const f=fixture(t,'restovector'),a=installation(f),first=a.activate(),c=await signedClaims(first.permit,f.trust,'permit');
  const adapter=restaurantAdapter({trust:f.trust,device:a.binding(),privateKey:a.privateKey,organization:c.organization,branch:c.branch,clock:f.clock,emergencyMinutes:5,
    authenticate:token=>({id:token,branch:token==='foreign'?'another':c.branch,modules:['kitchen']})});await adapter.update(first.permit);
  const server=restaurantHttp(adapter);await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>server.close());
  const post=async(token,body)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/lan/v1/session',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)});return [r.status,await r.json()]};
  const open={action:'open',module:'kitchen'};assert.equal((await post('foreign',open))[0],403);assert.equal((await post('staff',{...open,module:'bar'}))[0],403);
  const [status,{session}]=await post('one',open);assert.equal(status,200);await post('two',open);await post('three',open);assert.equal((await post('four',open))[0],409);
  const [,r]=await post('one',{action:'order',session});f.advance(7*DAY+1);assert.equal((await post('one',open))[0],403);assert.equal((await post('one',{action:'finish',order:r.order}))[0],200);
});
test('bot unavailable retains consented ticket and retries without sending recipes',async t=>{
  const f=fixture(t),a=installation(f);a.activate();a.call('support',{message:'Вопрос',forward:false});a.call('support',{message:'Проверка',forward:true});
  await deliver(f.s,()=>{throw Error()});assert.equal(f.s.first('select status from outbox').status,'pending');f.advance(DAY);let out;await deliver(f.s,m=>out=m);assert.match(out,/Проверка/);assert.equal(f.s.first('select status from outbox').status,'delivered');
});
test('HTTP Host, CSRF, private admin, role and signed idempotent test payment webhook',async t=>{
  const f=fixture(t),admin=staff(f.s),config={dir:f.dir,appOrigin:'http://127.0.0.1:99'};
  const servers=listeners(f.s,config);for(const [k,s] of Object.entries(servers)){await new Promise(ok=>s.listen(0,'127.0.0.1',ok));config[k+'Port']=s.address().port;config[k+'Origin']='http://127.0.0.1:'+s.address().port;t.after(()=>s.close())}
  const api=config.apiOrigin,base=config.adminOrigin+'/admin/v1/',post=(url,obj,headers={})=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(obj)});
  assert.equal((await fetch(api+'/admin/v1/me')).status,404);assert.equal((await fetch(base+'me')).status,401);assert.equal((await fetch(api+'/v1/health',{headers:{Origin:'https://other.invalid'}})).status,403);
  const r=await post(base+'login',{name:'admin',password:admin.password,otp:admin.auth.recovery[0]},{origin:config.adminOrigin});assert.equal(r.status,200);const cookie=r.headers.get('set-cookie').split(';')[0],{csrf}=await r.json();
  assert.equal((await post(base+'logout',{}, {cookie,origin:config.adminOrigin})).status,403);assert.equal((await post(base+'logout',{}, {cookie,origin:config.adminOrigin,'x-csrf-token':csrf})).status,200);
  const p={external:uid(),license:f.license,kind:'payment',amount:100,currency:'RUB'};process.env.SM_TEST_PAYMENT_SECRET=secret();t.after(()=>delete process.env.SM_TEST_PAYMENT_SECRET);
  assert.equal((await post(api+'/v1/test/payment',p)).status,401);const sig=createHmac('sha256',process.env.SM_TEST_PAYMENT_SECRET).update(JSON.stringify(p)).digest('hex');
  for(let n=0;n<2;n++)assert.equal((await post(api+'/v1/test/payment',p,{'x-sm-signature':sig})).status,200);assert.equal(f.s.first('select count(*) n from payments').n,1);
});
test('consented reminders, package change, legal revision and release signatures',async t=>{
  const {reminders}=await import('../delivery.mjs'),f=fixture(t),a=installation(f),admin=staff(f.s);a.activate();
  f.advance(23*DAY);reminders(f.s);assert.equal(a.call('inbox').notices.length,0);a.call('preferences',{reminders:true});reminders(f.s);reminders(f.s);assert.equal(a.call('inbox').notices.length,1);
  const added=admin.cmd('plan',{product:f.product,trialDays:2,offlineDays:1,features:['limited'],devices:1});admin.cmd('replan',{license:f.license,plan:added.id});assert.deepEqual((await signedClaims(a.call('refresh').permit,f.trust,'permit')).features,['limited']);
  admin.cmd('document',{product:f.product,title:'Проект документа',version:'1',body:'Тестовая редакция',effective:f.clock()});const doc=f.s.first('select id from documents').id;
  a.call('consent',{document:doc});a.call('consent',{document:doc});assert.equal(f.s.first('select count(*) n from consents').n,1);
  const data=Buffer.from('local test archive');admin.cmd('release',{product:f.product,channel:'test',version:'0.1.1',url:'https://example.invalid/client.zip',sha256:digest(data),notes:'Тест',rollout:20});
  const manifest=await signedClaims(f.s.first('select manifest from releases').manifest,f.trust,'release');assert.equal(manifest.sha256,digest(data));assert.notEqual(manifest.sha256,digest(Buffer.concat([data,Buffer.from('x')])));
});
test('private update bytes require a signed release, entitled device and matching audience',async t=>{
  const {Readable}=await import('node:stream'),{upload}=await import('../artifacts.mjs'),f=fixture(t),admin=staff(f.s),a=installation(f);a.activate();
  const bytes=Buffer.from([80,75,3,4,0,1]),input=Readable.from([bytes]);input.headers={'content-type':'application/zip','content-length':String(bytes.length)};
  const file=await upload(f.s,input,f.product,admin.user.id),data={sha256:file.sha256,channel:'test'};assert.throws(()=>a.call('download',data),/RELEASE/);
  admin.cmd('release',{product:f.product,version:'1.2.1',channel:'test',notes:'Обновление',sha256:file.sha256});assert.equal(a.call('download',data).size,bytes.length);
  const k=secret(),d=secret(),b=backup(f.s,join(f.dir,'copies'),d,k),dest=join(f.dir,'cold');
  restore(b,dest,'test',d,k);assert.deepEqual(readFileSync(join(dest,'artifacts',file.sha256)),bytes);
  const sealed=join(b,'artifacts',file.sha256+'.sm'),corrupted=readFileSync(sealed);corrupted[48]^=1;writeFileSync(sealed,corrupted);assert.throws(()=>restore(b,dest+'2','test',d,k));
  assert.throws(()=>a.call('download',{...data,channel:'stable'}),/RELEASE/);admin.cmd('licenses',{ids:[f.license],operation:'revoke'});assert.throws(()=>a.call('download',data),/REVOKED/);
});
test('versioned discount quote is frozen at issue; migration preserves existing owners and environment',t=>{
  const f=fixture(t),s=f.s,second=s.owner('Второй');
  s.plan(f.product,{trialDays:30,offlineDays:7,devices:1,features:['work'],priceMinor:5999,discountPct:15,promo:'TEST15'});
  assert.equal(s.quote(f.product).price,5999);assert.equal(s.quote(f.product,'test15').price,5099);assert.throws(()=>s.quote(f.product,'other'),/PROMO/);
  const id=s.issue(second.id,f.product,'trial',null,'TEST15');s.plan(f.product,{trialDays:2,offlineDays:1,devices:1,features:[],priceMinor:100});assert.equal(s.first('select price from quotes where license=?',id).price,5099);
  s.db.exec('drop table replies; drop table ticket_priority; drop table quotes; drop table published_files; drop table artifacts; pragma user_version=1');
  assert.throws(()=>openStore(f.dir,'production'),/ENVIRONMENT/);const updated=openStore(f.dir,'test');try{assert.equal(updated.first('pragma user_version').user_version,2);assert.equal(updated.first('select count(*) n from owners').n,2)}finally{updated.db.close()}
});
test('support replies preserve history and priority, and signed operations cannot cross tenants',t=>{
  const f=fixture(t),a=installation(f),admin=staff(f.s),other=f.s.owner('Другой');f.s.issue(other.id,f.product);const b=installation({...f,user:other});b.activate();a.activate();
  const {id}=a.call('support',{message:'Вопрос'});admin.cmd('answer',{id,answer:'Первый'});admin.cmd('answer',{id,answer:'Второй'});admin.cmd('priority',{id,priority:'high'});
  assert.equal(a.call('inbox').history.length,2);assert.equal(b.call('inbox').history.length,0);assert.equal(view(f.s,'support',admin.user)[0].priority,'high');
});
test('private release ZIP is delivered through HTTP only to an authorized installation',async t=>{
  const f=fixture(t),admin=staff(f.s),device=installation(f);device.activate();
  const c={dir:f.dir},servers=listeners(f.s,c);for(const [k,s] of Object.entries(servers)){await new Promise(ok=>s.listen(0,'127.0.0.1',ok));c[k+'Origin']='http://127.0.0.1:'+s.address().port;c[k+'Port']=s.address().port;t.after(()=>s.close())}
  const login=await fetch(c.adminOrigin+'/admin/v1/login',{method:'POST',headers:{Origin:c.adminOrigin,'Content-Type':'application/json'},body:JSON.stringify({name:'admin',password:admin.password,otp:admin.auth.recovery[0]})});
  const cookie=login.headers.get('set-cookie').split(';')[0],{csrf}=await login.json(),bytes=Buffer.from([80,75,3,4,0,3]);
  const headers={cookie,Origin:c.adminOrigin,'Content-Type':'application/zip','X-CSRF-Token':csrf},uri=c.adminOrigin+'/admin/v1/artifact?product='+f.product;
  assert.equal((await fetch(uri,{method:'POST',headers:{...headers,'X-CSRF-Token':''},body:bytes})).status,403);
  const added=await fetch(uri,{method:'POST',headers,body:bytes});assert.equal(added.status,201);const {sha256}=await added.json();
  admin.cmd('release',{product:f.product,version:'1.2.1',channel:'test',notes:'Обновление',sha256});
  const fetchFile=()=>fetch(c.apiOrigin+'/v1/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(device.body('download',{sha256,channel:'test'}))});
  const r=await fetchFile();assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);
  admin.cmd('release',{product:f.product,version:'1.2.0',channel:'test',notes:'Откат',url:'https://example.invalid/approved.zip',sha256:digest('approved')});
  assert.equal((await fetchFile()).status,403);
});
test('staged rotation and migration fence preserve the current issuer until explicit cutover',async t=>{
  const f=fixture(t),a=installation(f);const original=a.activate(),kid=f.s.prepareKey();
  const during=a.call('refresh');await signedClaims(during.permit,f.trust,'permit');f.s.activateKey(kid);
  await assert.rejects(signedClaims(a.call('refresh').permit,f.trust,'permit'));await signedClaims(original.permit,{...f.trust,keys:f.s.trust()},'permit');
  const c={dir:f.dir},srv=listeners(f.s,c).api;await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));c.apiOrigin='http://127.0.0.1:'+srv.address().port;t.after(()=>srv.close());
  f.s.run("insert into meta values('frozen','1')");assert.equal((await fetch(c.apiOrigin+'/v1/challenge')).status,503);assert.equal((await fetch(c.apiOrigin+'/v1/health')).status,200);
  f.s.run("update meta set value='0' where key='frozen'");assert.equal((await fetch(c.apiOrigin+'/v1/challenge')).status,200);
});
