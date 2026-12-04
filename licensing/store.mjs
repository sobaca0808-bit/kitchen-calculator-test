import {DatabaseSync} from 'node:sqlite';
import {generateKeyPairSync,randomUUID,randomBytes,createHash,sign,verify,createPublicKey} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';

export const DAY=86400000;
export const uid=randomUUID;
export const secret=()=>randomBytes(32).toString('base64url');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export class Failure extends Error {constructor(status,code){super(code);this.status=status;this.code=code}}
export function need(value,status=400,code='INVALID'){if(!value)throw new Failure(status,code)}
export function word(v,max=180){need(typeof v==='string' && v.trim().length>0 && v.length<=max);return v.trim()}
export function integer(v,min,max){need(Number.isSafeInteger(v)&&v>=min&&v<=max);return v}
export function list(v){need(Array.isArray(v)&&v.length<=256);return [...new Set(v.map(x=>word(x,80)))]}
export function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}
export const types=['individual','complex','trial','free','term','perpetual','subscription','gift','demo','test','service','partner','corporate'];
const schema=`
create table meta(key text primary key,value text not null);
create table products(id text primary key,name text not null,kind text not null,status text not null,details text not null);
create table plans(id text primary key,product text not null references products,version integer not null,policy text not null,created integer not null,unique(product,version));
create table owners(id text primary key,label text not null,recovery text not null unique,org text not null,branch text not null);
create table licenses(id text primary key,owner text not null references owners,product text not null references products,plan text not null references plans,kind text not null,status text not null,first integer,end integer,unique(owner,product));
create table devices(id text primary key,license text not null references licenses,key_json text not null,thumb text not null,active integer not null,created integer not null,unique(license,thumb));
create table challenges(id text primary key,nonce text not null,expires integer not null);
create table admins(id text primary key,name text not null unique,hash text not null,salt text not null,otp text not null,last_step integer not null default -1,role text not null,recovery text not null);
create table sessions(token text primary key,admin text not null references admins,csrf text not null,expires integer not null);
create table audit(id integer primary key,at integer not null,actor text not null,action text not null,subject text not null,reason text not null);
create trigger no_audit_update before update on audit begin select raise(abort,'immutable'); end;
create trigger no_audit_delete before delete on audit begin select raise(abort,'immutable'); end;
create table payments(id text primary key,external text not null unique,license text not null references licenses,amount integer not null,currency text not null,kind text not null,at integer not null);
create table releases(id text primary key,product text not null references products,channel text not null,manifest text not null,at integer not null);
create table tickets(id text primary key,owner text not null references owners,product text not null references products,kind text not null,message text not null,status text not null,answer text not null,at integer not null);
create table outbox(id text primary key,kind text not null,reference text not null,status text not null,attempts integer not null,next integer not null,unique(kind,reference));
create table templates(id text primary key,text text not null);
create table documents(id text primary key,product text not null references products,title text not null,version text not null,body text not null,effective integer not null,unique(product,title,version));
create table consents(id text primary key,owner text not null references owners,document text not null references documents,at integer not null,unique(owner,document));
create table commands(id text primary key,actor text not null,fingerprint text not null,result text not null);
create table policy(name text primary key,value text not null);
create table notices(id text primary key,owner text not null references owners,product text not null references products,kind text not null,body text not null,at integer not null,unique(owner,product,kind));
create table preferences(owner text not null references owners,product text not null references products,reminders integer not null,primary key(owner,product));
pragma user_version=1;`;
export function openStore(directory,environment,{create=false,clock=Date.now}={}){
  need(['test','production'].includes(environment));const dir=resolve(directory),file=join(dir,'center.sqlite');
  mkdirSync(dir,{recursive:true,mode:0o700});need(create?!existsSync(file):existsSync(file),409,'STORE_STATE');
  const db=new DatabaseSync(file);
  try{return initializeStore(db,dir,environment,create,clock)}
  catch(error){db.close();throw error}
}
function initializeStore(db,dir,environment,create,clock){
  db.exec('pragma foreign_keys=on; pragma journal_mode=WAL; pragma busy_timeout=3000; pragma synchronous=FULL;');
  if(create)transaction(db,()=>{db.exec(schema);db.prepare('insert into meta values(?,?)').run('environment',environment)});
  need([1,2].includes(db.prepare('pragma user_version').get().user_version) && db.prepare("select value from meta where key='environment'").get()?.value===environment,409,'ENVIRONMENT');
  if(db.prepare('pragma user_version').get().user_version===1)transaction(db,()=>{
    if(db.prepare('pragma user_version').get().user_version===2)return;
    db.exec(`
create table artifacts(product text not null references products,sha256 text not null,size integer not null,at integer not null,primary key(product,sha256));
create table published_files(product text not null references products,sha256 text not null,channel text not null,rollout integer not null,primary key(product,sha256,channel));
create table replies(id text primary key,ticket text not null references tickets,body text not null,at integer not null);
create table ticket_priority(ticket text primary key references tickets,priority text not null);
create table quotes(license text primary key references licenses,price integer not null,currency text not null,promotion text not null);
pragma user_version=2;`);
  });
  const first=(sql,...args)=>db.prepare(sql).get(...args),all=(sql,...args)=>db.prepare(sql).all(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
  const audit=(actor,action,subject='',reason='')=>run('insert into audit(at,actor,action,subject,reason) values(?,?,?,?,?)',clock(),actor,action,subject,reason);
  const keysDir=join(dir,'keys');mkdirSync(keysDir,{mode:0o700,recursive:true});
  function prepareKey(){
    const pair=generateKeyPairSync('ed25519'),id=uid();
    writeFileSync(join(keysDir,id+'.pem'),pair.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});
    const pub=pair.publicKey.export({format:'jwk'});
    transaction(db,()=>{run('insert into meta values(?,?)','pub:'+id,JSON.stringify(pub));audit('owner-cli','key.prepare',id)});return id;
  }
  function activateKey(id){
    need(typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)&&first('select key from meta where key=?','pub:'+id)&&existsSync(join(keysDir,id+'.pem')),404,'KEY');
    transaction(db,()=>{run("insert or replace into meta values('active',?)",id);audit('owner-cli','key.activate',id)});
  }
  function rotate(){const kid=prepareKey();activateKey(kid);return kid}
  if(create)rotate();
  function trust(){return Object.fromEntries(all("select * from meta where key like 'pub:%'").map(k=>[k.key.slice(4),JSON.parse(k.value)]))}
  function signed(purpose,claims){
    const kid=first("select value from meta where key='active'").value;
    const data=Buffer.from(JSON.stringify({schema:1,environment,purpose,kid,...claims})).toString('base64url');
    return data+'.'+sign(null,Buffer.from(data),readFileSync(join(keysDir,kid+'.pem'))).toString('base64url');
  }
  function product(id,name,kind,details={}){
    word(id,80);need(/^[a-z0-9][a-z0-9-]*$/.test(id));need(['single','complex'].includes(kind));
    run('insert into products values(?,?,?,?,?)',id,word(name),kind,'draft',JSON.stringify(details));
  }
  function plan(product,policy){
    need(first('select id from products where id=?',product),404);
    const p={trialDays:integer(policy.trialDays,1,365),offlineDays:integer(policy.offlineDays,1,7),devices:integer(policy.devices,1,10000),seats:integer(policy.seats??1,1,100000),features:list(policy.features),priceMinor:integer(policy.priceMinor??0,0,1e12),currency:word(policy.currency??'RUB',3)};
    need(/^[A-Z]{3}$/.test(p.currency));
    p.discountPct=integer(policy.discountPct??0,0,100);p.promo=String(policy.promo||'').trim().toUpperCase();
    need(!p.promo||/^[A-Z0-9_-]{1,40}$/.test(p.promo));const id=uid();
    run('insert into plans values(?,?,?,?,?)',id,product,first('select coalesce(max(version),0)+1 n from plans where product=?',product).n,JSON.stringify(p),clock());return id;
  }
  if(create)transaction(db,()=>{for(const [id,name,days,kind] of [['kitchen-bureau','Кухонное бюро',30,'single'],['base-calculator','Базовый калькулятор',3,'single'],['restovector','РестоВектор','30','complex']]){
    product(id,name,kind);plan(id,{trialDays:Number(days),offlineDays:7,devices:1,seats:kind==='single'?1:3,features:kind==='single'?['work']:['kitchen','stock','floor']});
    run("update products set status='local' where id=?",id);
  }});
  function owner(label,org=uid(),branch=uid()){
    const id=uid(),code=secret();run('insert into owners values(?,?,?,?,?)',id,word(label),digest(code),word(org),word(branch));return {id,code};
  }
  function quote(productId,promotion=''){
    const record=first('select id,policy,version from plans where product=? order by version desc limit 1',productId);need(record,404,'PLAN');
    const p=JSON.parse(record.policy),code=String(promotion||'').trim().toUpperCase();need(!code||code===p.promo,400,'PROMO');
    const pct=p.promo&&!code?0:p.discountPct||0;
    return {plan:record.id,version:record.version,price:Math.round(p.priceMinor*(100-pct)/100),currency:p.currency,promotion:code};
  }
  function issue(ownerId,productId,kind='trial',until=null,promotion=''){
    need(types.includes(kind));const record=first('select * from products where id=?',productId);
    need(record&&(['local','published'].includes(record.status)||record.status==='draft'&&kind==='test'),409,'PRODUCT_CLOSED');
    const terms=quote(productId,promotion);
    if(!['trial','perpetual','free'].includes(kind))integer(until,clock()+1,8640000000000000);
    const id=uid();run('insert into licenses values(?,?,?,?,?,?,null,?)',id,ownerId,productId,terms.plan,kind,'created',until);run('insert into quotes values(?,?,?,?)',id,terms.price,terms.currency,terms.promotion);return id;
  }
  function challenge(){run('delete from challenges where expires<=?',clock());const id=uid(),nonce=secret();run('insert into challenges values(?,?,?)',id,nonce,clock()+90000);return {id,nonce}}
  function proof(body,action){
    const {id,signature,key,product,device}=body;need(typeof id==='string'&&typeof signature==='string'&&signature.length<=160);
    const c=first('delete from challenges where id=? returning *',id);need(c&&c.expires>clock(),401,'CHALLENGE');
    need(key?.kty==='EC'&&key.crv==='P-256'&&typeof key.x==='string'&&typeof key.y==='string'&&!key.d,401,'DEVICE_KEY');
    const pub={kty:'EC',crv:'P-256',x:key.x,y:key.y};
    const msg=JSON.stringify([1,environment,action,word(product,80),device||'',id,c.nonce,body.data||{}]);
    let valid=false;try{valid=verify('sha256',Buffer.from(msg),{key:createPublicKey({key:pub,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url'))}catch{}
    need(valid,401,'PROOF');return {pub,thumb:digest(JSON.stringify(pub))};
  }
  function client(action,body){
    const {pub,thumb}=proof(body,action);
    return transaction(db,()=>{
      let license,device;
      if(action==='activate'){
        const user=first('select id from owners where recovery=?',digest(word(body.data?.code,150)));need(user,401,'CODE');
        license=first('select * from licenses where owner=? and product=?',user.id,body.product);need(license,403,'NOT_ISSUED');
        device=first('select * from devices where license=? and thumb=?',license.id,thumb);
      }else{
        device=first('select * from devices where id=? and thumb=? and active=1',word(body.device),thumb);need(device,403,'DEVICE');
        license=first('select * from licenses where id=? and product=?',device.license,body.product);need(license,403,'AUDIENCE');
      }
      const now=clock(),p=JSON.parse(first('select policy from plans where id=?',license.plan).policy);
      if(action==='preferences'){need(typeof body.data?.reminders==='boolean');run('insert or replace into preferences values(?,?,?)',license.owner,license.product,Number(body.data.reminders));return {ok:true}}
      if(action==='inbox')return {history:all('select r.ticket,r.body,r.at from replies r join tickets t on t.id=r.ticket where t.owner=? and t.product=? order by r.at desc limit 100',license.owner,license.product),notices:all('select kind,body,at from notices where owner=? and product=? order by at desc limit 50',license.owner,license.product),tickets:all('select id,kind,message,status,answer,at from tickets where owner=? and product=? order by at desc limit 50',license.owner,license.product)};
      if(action==='consent'){
        const doc=first('select id from documents where id=? and product=? and effective<=?',word(body.data?.document),license.product,now);need(doc,404);
        run('insert or ignore into consents values(?,?,?,?)',uid(),license.owner,doc.id,now);return {ok:true};
      }
      if(action==='support'){
        const id=uid();const text=word(body.data?.message,2000),kind=word(body.data?.kind||'question',32);
        run("insert into tickets values(?,?,?,?,?,'open','',?)",id,license.owner,license.product,kind,text,now);
        if(body.data?.forward===true)run("insert into outbox values(?,?,?,'pending',0,?)",uid(),'ticket',id,now);
        audit('client','ticket.create',id);return {id};
      }
      if(action==='detach'){run('update devices set active=0 where id=?',device.id);audit('client','device.detach',device.id);return {ok:true}}
      need(['active','created'].includes(license.status),403,license.status.toUpperCase());
      if(license.end!==null)need(license.end>now,403,'EXPIRED');
      if(!device){
        need(first('select count(*) n from devices where license=? and active=1',license.id).n<p.devices,403,'DEVICE_LIMIT');
        device={id:uid(),active:1};run('insert into devices values(?,?,?,?,1,?)',device.id,license.id,JSON.stringify(pub),thumb,now);audit('client','device.activate',device.id);
      }
      need(device.active===1,403,'DEVICE');
      if(license.status==='created'){
        license.first=now;license.end=license.kind==='trial'?now+p.trialDays*DAY:license.end;
        run("update licenses set status='active',first=?,end=? where id=?",now,license.end,license.id);audit('client','license.start',license.id);
      }
      if(action==='download'){
        const file=first('select a.size,a.sha256,f.rollout from artifacts a join published_files f using(product,sha256) where a.product=? and a.sha256=? and f.channel=?',license.product,word(body.data?.sha256,64),word(body.data?.channel,10));
        need(file&&parseInt(digest(device.id).slice(0,8),16)%100<file.rollout,403,'RELEASE');return file;
      }
      const who=first('select org,branch from owners where id=?',license.owner);
      return {device:device.id,permit:signed('permit',{product:license.product,license:license.id,installation:device.id,thumb,organization:who.org,branch:who.branch,features:p.features,seats:p.seats,activated_at:license.first,issued_at:now,expires_at:license.end,offline_until:Math.min(now+p.offlineDays*DAY,license.end??Infinity)})};
    });
  }
  return {db,dir,environment,clock,first,all,run,audit,rotate,prepareKey,activateKey,trust,signed,product,plan,owner,quote,issue,challenge,client};
}
