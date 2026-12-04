import {scryptSync,randomBytes,timingSafeEqual} from 'node:crypto';
import {statfsSync} from 'node:fs';
import {TOTP,Secret} from 'otpauth';
import {uid,secret,digest,word,list,integer,need,DAY,transaction} from './store.mjs';

export const sections=['dashboard','products','licenses','plans','owners','finance','updates','support','notifications','security','legal','server'];
export function addAdmin(s,name,password,role){
  word(name,80);need(password.length>=14&&password.length<=160);need(['owner','support','auditor'].includes(role));
  const salt=secret(),hash=scryptSync(password,salt,64).toString('hex'),otp=new Secret({size:20}).base32;
  const recovery=Array.from({length:6},()=>randomBytes(12).toString('hex'));
  s.run('insert into admins(id,name,hash,salt,otp,role,recovery) values(?,?,?,?,?,?,?)',uid(),name,hash,salt,otp,role,JSON.stringify(recovery.map(digest)));
  return {otp,recovery,uri:new TOTP({issuer:'СМ Лицензии',label:name,secret:otp}).toString()};
}
function passwordOK(user,value){return typeof value==='string'&&value.length<=160&&timingSafeEqual(scryptSync(value,user.salt,64),Buffer.from(user.hash,'hex'))}
export function login(s,{name,password,otp}){
  const u=s.first('select * from admins where name=?',word(name,80));
  if(!u||!passwordOK(u,password)){s.audit('anonymous','login.failed');need(false,401,'LOGIN')}
  const recovery=JSON.parse(u.recovery),hash=digest(word(otp,100));
  const delta=new TOTP({secret:u.otp}).validate({token:otp,timestamp:s.clock(),window:1});
  const step=Math.floor(s.clock()/30000)+(delta??0);
  if(recovery.includes(hash))s.run('update admins set recovery=? where id=?',JSON.stringify(recovery.filter(x=>x!==hash)),u.id);
  else if(delta!==null&&step>u.last_step)s.run('update admins set last_step=? where id=?',step,u.id);
  else{s.audit(u.id,'login.failed');need(false,401,'LOGIN')}
  const token=secret(),csrf=secret();s.run('delete from sessions where expires<=?',s.clock());s.run('insert into sessions values(?,?,?,?)',digest(token),u.id,csrf,s.clock()+4*3600000);
  s.audit(u.id,'login');return {token,csrf,role:u.role};
}
const queries={
 products:'select id,name,kind,status,details from products',
 licenses:"select id,owner,product,plan,kind,case when status='active' and end<=:now then 'expired' else status end status,first,end from licenses",
 plans:'select id,product,version,policy,created from plans',
 owners:'select id,label,org,branch from owners',
 devices:'select id,license,active,created from devices',
 finance:'select * from payments',
 updates:'select * from releases',
 support:'select * from tickets',
 notifications:'select * from outbox',
 notices:'select * from notices',
 templates:'select * from templates',
 security:'select * from audit',legal:'select * from documents',
 consents:'select id,owner,document,at from consents',
};
export function view(s,section,user,{q='',page=1,period=30,sort='',direction='asc'}={}){
  if(user.role==='support')need(['dashboard','support','owners','licenses','devices'].includes(section),403,'ROLE');
  if(section==='dashboard'){
    const now=s.clock(),from=now-integer(Number(period),1,3650)*DAY;
    const rows=['products','owners','devices','licenses','tickets','payments'].filter(name=>user.role!=='support'||!['payments','products'].includes(name)).map(name=>({name,count:s.first('select count(*) n from '+name).n}));
    rows.push({name:'organizations',count:s.first('select count(distinct org) n from owners').n},
      {name:'newDevices',count:s.first('select count(*) n from devices where created>=?',from).n},
      {name:'newTickets',count:s.first('select count(*) n from tickets where at>=?',from).n},
      {name:'expiring',count:s.first("select count(*) n from licenses where status='active' and end>? and end<=?",now,now+7*DAY).n});
    for(const state of ['created','active','expired','suspended','revoked']){
      const n=s.first("select count(*) n from licenses where (case when status='active' and end<=? then 'expired' else status end)=?",now,state).n;
      rows.push({name:state,count:n});
    }return rows;
  }
  if(section==='server')return [{database:s.first('pragma quick_check').quick_check,environment:s.environment,schema:1,pending:s.first("select count(*) n from outbox where status='pending'").n,freeMiB:Math.floor(statfsSync(s.dir).bavail*statfsSync(s.dir).bsize/1048576),lastBackup:s.first("select value from meta where key='backupAt'")?.value||null}];
  need(Object.hasOwn(queries,section),404);const sql=queries[section],params=sql.includes(':now')?{now:s.clock()}:{};
  // Columns originate exclusively from these fixed queries.
  const columns=s.db.prepare(sql).columns().map(c=>c.name);
  const order=columns.includes(sort)?'\"'+sort+'\" '+(direction==='desc'?'desc':'asc'):(section==='security'?'id desc':'1');
  return s.db.prepare('select * from ('+sql+') where '+columns.map(c=>'cast("'+c+'" as text) like :filter').join(' or ')+' order by '+order+' limit 51 offset :offset').all({...params,filter:'%'+String(q).slice(0,120)+'%',offset:(integer(Number(page),1,1000000)-1)*50});
}
function changeLicense(s,id,op,days){
  const l=s.first('select * from licenses where id=?',word(id));need(l,404);
  if(op==='extend'){need(l.status!=='revoked'&&l.end!==null,409,'TRANSITION');const end=Math.max(s.clock(),l.end)+integer(days,1,36500)*DAY;s.run('update licenses set end=? where id=?',end,id);return}
  const target={suspend:'suspended',resume:l.first===null?'created':'active',revoke:'revoked'}[op];
  need(target&&((op==='resume'&&l.status==='suspended')||(op==='suspend'&&['active','created'].includes(l.status))||(op==='revoke'&&l.status!=='revoked')),409,'TRANSITION');
  s.run('update licenses set status=? where id=?',target,id);
}
export function savePayment(s,p){
  const amount=integer(p.amount,1,1e12),currency=word(p.currency,3),external=word(p.external,200);need(/^[A-Z]{3}$/.test(currency)&&['payment','refund','charge'].includes(p.kind));
  const previous=s.first('select * from payments where external=?',external);
  if(previous){need(previous.amount===amount&&previous.currency===currency&&previous.kind===p.kind&&previous.license===p.license,409,'DUPLICATE');return {id:previous.id}}
  need(s.first('select id from licenses where id=?',word(p.license)),404);const id=uid();
  s.run('insert into payments values(?,?,?,?,?,?,?)',id,external,p.license,amount,currency,p.kind,s.clock());return {id};
}
export function command(s,user,input){
  const {action,payload:p={},requestId,reason,password}=input;
  need(user.role==='owner'||(user.role==='support'&&action==='answer'),403,'ROLE');
  word(reason,250);word(requestId,100);need(passwordOK(s.first('select * from admins where id=?',user.id),password),403,'CONFIRM');
  return transaction(s.db,()=>{
    const fp=digest(JSON.stringify([action,p,reason])),old=s.first('select * from commands where id=?',requestId);
    if(old){need(old.actor===user.id&&old.fingerprint===fp,409,'DUPLICATE');return JSON.parse(old.result)}
    let result={ok:true};
    switch(action){
    case 'product':s.product(p.id,p.name,p.kind,{description:String(p.description||'').slice(0,500),support:String(p.support||'').slice(0,220),platform:String(p.platform||'PWA').slice(0,80),editions:list(p.editions||[]),modules:list(p.modules||[])});break;
    case 'plan':result={id:s.plan(p.product,p)};break;
    case 'publish':{
      need(s.first('select id from plans where product=?',p.product),409,'PLAN');
      need(s.first("select id from licenses where product=? and kind='test' and first is not null",p.product),409,'TEST_REQUIRED');
      s.run("update products set status='published' where id=?",p.product);break;
    }
    case 'archive':need(s.run("update products set status='archived' where id=?",word(p.product)).changes,404);break;
    case 'owner':result=s.owner(p.label,p.org||uid(),p.branch||uid());break;
    case 'issue':{
      result={id:s.issue(word(p.owner),word(p.product),p.kind,p.end||null)};break;
    }
    case 'licenses':{
      need(Array.isArray(p.ids)&&p.ids.length>0&&p.ids.length<=200);const ids=[...new Set(p.ids)];
      for(const id of ids)changeLicense(s,id,p.operation,p.days);
      result={count:ids.length};break;
    }
    case 'replan':{
      const plan=s.first('select * from plans where id=?',word(p.plan)),license=s.first('select * from licenses where id=?',word(p.license));
      need(plan&&license&&plan.product===license.product&&license.status!=='revoked',409,'TRANSITION');
      const policy=JSON.parse(plan.policy);need(s.first('select count(*) n from devices where license=? and active=1',license.id).n<=policy.devices,409,'DEVICE_LIMIT');
      s.run('update licenses set plan=? where id=?',plan.id,license.id);break;
    }
    case 'reminders':{
      need(Array.isArray(p.days)&&p.days.length>0&&p.days.length<=7);const days=[...new Set(p.days.map(d=>integer(Number(d),1,90)))];
      s.run("insert or replace into policy values('reminders',?)",JSON.stringify(days));break;
    }
    case 'detach':need(s.run('update devices set active=0 where id=? and active=1',word(p.device)).changes,409,'DEVICE');break;
    case 'payment':result=savePayment(s,p);break;
    case 'release':{
      const url=new URL(word(p.url,1000));need(url.protocol==='https:'&&!url.username&&!url.password);
      need(['test','stable'].includes(p.channel)&&/^[a-f0-9]{64}$/.test(p.sha256));const id=uid();
      const manifest=s.signed('release',{id,product:p.product,version:word(p.version),channel:p.channel,url:url.href,sha256:p.sha256,notes:word(p.notes,1000),rollout:integer(p.rollout??100,0,100),api:1});
      s.run('insert into releases values(?,?,?,?,?)',id,word(p.product),p.channel,manifest,s.clock());break;
    }
    case 'answer':need(s.run("update tickets set status='answered',answer=? where id=?",word(p.answer,2000),word(p.id)).changes,404);break;
    case 'template':s.run('insert or replace into templates values(?,?)',word(p.id,60),word(p.text,1000));break;
    case 'document':s.run('insert into documents values(?,?,?,?,?,?)',uid(),word(p.product),word(p.title),word(p.version),word(p.body,16000),integer(p.effective,0,8640000000000000));break;
    case 'admin':result=addAdmin(s,word(p.name),word(p.newPassword),word(p.role));break;
    default:need(false,404);
    }
    s.audit(user.id,action,String(p.id||p.product||p.license||result.id||''),reason);
    // Recovery credentials are shown once and never persisted in the command receipt.
    s.run('insert into commands values(?,?,?,?)',requestId,user.id,fp,JSON.stringify(result.code||result.otp?{id:result.id||null,alreadyIssued:true}:result));
    return result;
  });
}
