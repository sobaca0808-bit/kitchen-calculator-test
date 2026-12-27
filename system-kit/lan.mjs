import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {X509Certificate} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {validateNet,freePort,controlRequest,command,start,wait} from '../dispatcher/engine/process.mjs';
import {atomic,json,clean,need} from '../dispatcher/engine/files.mjs';
import {adapters,selectAdapter,sameAdapter,proxyHints} from '../dispatcher/engine/lan-network.mjs';
import {localCertificate,publicCA} from '../dispatcher/engine/lan-pki.mjs';
import {lanQR} from '../dispatcher/engine/lan-qr.mjs';

export const lanFile=root=>path.join(root,'lan.json');
export const readLan=root=>fs.existsSync(lanFile(root))?json(clean(lanFile(root))):null;
export function validateLan(cfg,list){
  const a=selectAdapter(cfg.bind,list);
  need(sameAdapter(cfg,a),'Изменился сетевой адаптер или подсеть. Выберите восстановление LAN.');
  const url=new URL(cfg.origin);
  need(url.protocol==='https:'&&url.hostname===cfg.bind&&Number(url.port)>0,'Для LAN требуется конкретный частный IPv4 и явный HTTPS-порт.');
  validateNet(cfg);
  return a;
}
export function activity(db){
  return {
    shifts:db.prepare('SELECT count(*) n FROM shifts WHERE closed IS NULL').get().n,
    orders:db.prepare("SELECT count(*) n FROM dining_orders WHERE state='open'").get().n
  };
}
export function ensureClosed({shifts,orders}){
  need(!shifts&&!orders,'Нельзя менять подключение: открытых смен '+shifts+', незакрытых заказов '+orders+'. Завершите их в РестоВекторе.');
}
function offlineActivity(config){
  const filename=path.join(config.data,'core.sqlite');
  if(!fs.existsSync(filename))return {shifts:0,orders:0};
  const db=new DatabaseSync(clean(filename),{readOnly:true});
  try{return activity(db)}finally{db.close()}
}
export async function info(root){
  const raw=await controlRequest(root,'lan-info');
  try{const x=JSON.parse(raw);return x.protocol===1?x:null}catch{return null}
}
export async function safeStop(root,config){
  if(!(await command(root,'ping'))){await freePort(config);ensureClosed(offlineActivity(config));return false}
  const before=await info(root);
  if(!before){
    // Old worker replied "ok" even for unknown commands; never trust it for automatic changes.
    throw Error('Работает прежняя версия служб. Завершите смены и заказы, остановите службы старым Диспетчером, затем откройте новый.');
  }
  ensureClosed(before);
  let result;
  try{result=JSON.parse(await controlRequest(root,'lan-stop'))}catch{throw Error('Служба не подтвердила безопасную остановку.')}
  need(result.ok,result.error||'Служба отказалась остановиться.');
  for(let i=0;i<100;i++){
    if(!(await command(root,'ping')))try{await freePort(config);ensureClosed(offlineActivity(config));return true}catch{}
    await wait(100);
  }
  throw Error('Служба не подтвердила завершение работы.');
}
function log(root,event,detail=''){
  // Keep logs bounded; never include private keys, cookies, passwords or proxy credentials.
  const file=path.join(root,'Config','SM-Dispatcher','lan.log');
  try{
    if(fs.existsSync(file)&&fs.statSync(file).size>512*1024)fs.renameSync(file,file+'.previous');
    fs.appendFileSync(file,JSON.stringify({at:new Date().toISOString(),event,detail})+'\n',{mode:0o600});
  }catch{}
}
function listAdapters(){try{return {list:adapters(),error:''}}catch{return {list:[],error:'Не удалось получить сетевые адаптеры.'}}}
export async function lanStatus(root,config){
  const {list,error}=listAdapters(),running=await command(root,'ping'),live=running?await info(root):null;
  let cfg=null,cert=null,ca=null,problem=error;
  const enabled=fs.existsSync(lanFile(root));
  try{
    cfg=readLan(root);
    if(cfg){
      const x=new X509Certificate(fs.readFileSync(clean(cfg.cert)));
      cert={expires:x.validTo,fingerprint:x.fingerprint256};
      validateLan(cfg,list);
      if(cfg.ca)ca=publicCA(root);
    }
  }catch(e){problem=e.message}
  let activityState={shifts:null,orders:null};
  try{activityState=running?(live||activityState):offlineActivity(config)}catch{if(!problem)problem='Не удалось проверить смены и заказы.'}
  let port=Number(new URL(config.origin).port);
  try{if(cfg)port=Number(new URL(cfg.origin).port)||port}catch{}
  let portState='Не проверено';
  if(cfg&&live?.active)portState='HTTPS слушает выбранный IP';
  else if(cfg)try{await freePort(cfg);portState='Свободен'}catch{portState='Занят или адрес недоступен'}
  const active=!!(live?.active&&cfg&&!problem&&live.origin===cfg.origin);
  const url=active?cfg.origin+'/business/':'';
  return {protocol:1,running,legacy:running&&!live,enabled,active,ip:cfg?.bind||'',port,portState,
    url,qr:url?lanQR(url):[],cert,ca:ca?{fingerprint:ca.fingerprint,expires:ca.expires,der:ca.der}:null,
    shifts:activityState.shifts??null,orders:activityState.orders??null,clients:live?.clients||[],
    adapters:list,diagnostics:proxyHints(list),problem:problem||live?.problem||'',
    firewall:'Защита не изменялась. Доступ подтверждается с телефона в основной Wi-Fi сети, не из гостевой.'};
}
async function confirmHTTPS(cfg,root){
  const ca=cfg.ca?publicCA(root)?.cert:fs.readFileSync(cfg.cert);
  await new Promise((resolve,reject)=>{
    const req=https.get(cfg.origin+'/api/v1/status',{ca,timeout:3500},res=>{
      res.resume();res.on('end',()=>res.statusCode===200?resolve():reject(Error('HTTPS не подтвердил готовность.')));
    });
    req.on('timeout',()=>req.destroy(Error('Истекло время проверки HTTPS.')));
    req.on('error',reject);
  });
}
export async function changeLan(root,config,launcher,action,{ip,cert,key}={}){
  let previous=null,invalid=null;
  try{previous=readLan(root)}catch(e){
    if(action==='enable')throw Error('Повреждена конфигурация LAN. Используйте «Восстановить» или «Выключить LAN».');
    invalid=fs.readFileSync(clean(lanFile(root)));
  }
  const wasRunning=await command(root,'ping');
  if(wasRunning){const live=await info(root);need(live,'Работает прежняя версия служб. Завершите смены и заказы и остановите её старым Диспетчером.');ensureClosed(live)}else ensureClosed(offlineActivity(config));
  let next=null;
  if(action!=='off'){
    const a=selectAdapter(ip|| (action==='restore'?previous?.bind:undefined));
    const port=Number(new URL(config.origin).port);
    need(port>0&&port<=65535,'Недопустимый порт LAN.');
    const origin='https://'+a.ip+':'+port;
    if(cert||key){need(cert&&key,'Нужна полная пара сертификата и ключа.');next={cert:clean(cert),key:clean(key)}}
    else if(previous?.ca&&previous.bind===a.ip){
      try{
        validateLan(previous);const x=new X509Certificate(fs.readFileSync(previous.cert));
        if(Date.parse(x.validTo)>Date.now()+30*86400000)next={cert:previous.cert,key:previous.key,ca:previous.ca};
      }catch{}
    }
    if(!next)next=localCertificate(root,a.ip,launcher);
    next={bind:a.ip,origin,adapter:{name:a.name,mask:a.mask,mac:a.mac},cert:next.cert,key:next.key,...(next.ca?{ca:next.ca}:{})};
    validateLan(next);
    if(!(wasRunning&&previous?.bind===next.bind&&previous?.origin===next.origin))await freePort(next);
  }
  await safeStop(root,config);
  if(invalid)fs.writeFileSync(path.join(root,'Config','SM-Dispatcher','lan-invalid-'+Date.now()+'.json'),invalid,{flag:'wx',mode:0o600});
  let wrote=false;
  try{
    if(next)atomic(lanFile(root),next);else fs.rmSync(lanFile(root),{force:true});
    wrote=true;
    await start(root,config);
    if(next){
      const live=await info(root);
      need(live?.active&&live.origin===next.origin,live?.problem||'LAN не подтвердил запуск.');
      await confirmHTTPS(next,root);
    }
    log(root,action,next?.origin||'Локальный режим');
    return await lanStatus(root,config);
  }catch(e){
    // No silent LAN fallback. Restore prior config only while services are stopped.
    if(wrote)try{
      await safeStop(root,config);
      if(previous)atomic(lanFile(root),previous);else fs.rmSync(lanFile(root),{force:true});
      if(wasRunning)await start(root,config);
    }catch{log(root,'rollback-error');throw Error('LAN не подтверждён; автоматический откат не завершён. Откройте диагностику, данные не удалялись.')}
    log(root,'change-error');
    throw Error('LAN не подтверждён. Прежняя конфигурация сохранена. '+e.message);
  }
}
export async function diagnoseLan(root,config){
  const s=await lanStatus(root,config);
  let httpsState='Не проверено';
  if(s.active)try{await confirmHTTPS(readLan(root),root);httpsState='Подтверждён сервер с доверенным сертификатом'}catch{httpsState='HTTPS не подтверждён'};
  let firewall=s.firewall;
  if(process.platform==='win32')try{
    const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const script=fileURLToPath(new URL('../dispatcher/win/firewall.ps1',import.meta.url));
    const {stdout}=await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-File',script],{
      env:{...process.env,SM_NODE_PATH:process.execPath,SM_PORT:String(s.port)},windowsHide:true,timeout:15000});
    const f=JSON.parse(stdout);
    firewall='Включённых профилей Windows: '+f.profiles+'; совпадений правил разрешения: '+f.allow+', блокировки: '+f.block+'. '+s.firewall;
  }catch{firewall='Не удалось прочитать правила Windows штатным способом. '+s.firewall}
  const result={...s,httpsState,firewall};
  log(root,'diagnose',JSON.stringify({active:s.active,ip:s.ip,port:s.port,httpsState,shifts:s.shifts,orders:s.orders,systemProxy:s.diagnostics.systemProxy,vpn:s.diagnostics.vpnAdapters.length}));
  return result;
}
