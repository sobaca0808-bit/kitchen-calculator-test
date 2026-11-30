import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {fs,path,need,profile,clean,inside,atomic,json,randomUUID,identify,verify,unpack,copyProgram,space,privateDir} from './files.mjs';
import {status,command,freePort,start,stop,validateNet} from './process.mjs';
import {inspect,lease,makePoint,point,recoverDB,digestFile} from './database.mjs';
const dirs=['Program','Data','Backups','Certificates','Logs','Config','Temp'];
export function defaults(root){return {format:1,program:path.join(root,'Program'),data:path.join(root,'Data'),backups:path.join(root,'Backups'),origin:'http://127.0.0.1:8787',bind:'',cert:'',key:'',version:'',lastUpdate:'',keep:7,hours:24,logKiB:512};}
function check(root,c){
 need(c.format===1,'Неизвестная версия настроек.');
 for(const k of ['program','data','backups']){clean(c[k]);need(c[k]!==path.parse(c[k]).root,'Нужна отдельная папка.');if(k==='program'&&c[k]===root)continue;for(const n of ['Config','Logs','Temp','Certificates']){const d=path.join(root,n);need(!inside(c[k],d)&&!inside(d,c[k]),'Пересекаются системные каталоги.');}}
 need((c.program===root||!inside(c.program,c.data)&&!inside(c.program,c.backups))&&!inside(c.data,c.program)&&!inside(c.backups,c.program)&&!inside(c.backups,c.data),'Каталоги программы, данных и копий пересекаются.');
 for(const [key,max] of [['keep',100],['hours',720],['logKiB',16384]])need(Number.isInteger(c[key])&&c[key]>=1&&c[key]<=max,'Проверьте числовые настройки.');
 validateNet(c);
}
function discover(root){
 const programs=[],databases=[],candidates=new Set([root,os.homedir()+'/.restovector',process.env.RV_DATA].filter(Boolean));
 for(const n of fs.readdirSync(root,{withFileTypes:true}))if(n.isDirectory()&&!n.isSymbolicLink())candidates.add(path.join(root,n.name));
 for(const dir of candidates){try{if(fs.existsSync(path.join(dir,profile.entry)))programs.push({path:dir,version:identify(dir)});}catch{}
 try{if(fs.existsSync(path.join(dir,'core.sqlite'))){const d=inspect(path.join(dir,'core.sqlite'));databases.push({path:dir,name:d.name,staff:d.staff,schema:d.schema,test:/test|тест/i.test(path.basename(dir))});}}catch{}}
 const cert=process.env.RV_CERT||path.join(root,'Certificates','server.pem'),key=process.env.RV_KEY||path.join(root,'Certificates','server-key.pem');
 const hints={};if(fs.existsSync(cert)&&fs.existsSync(key)){hints.cert=cert;hints.key=key;}
 if(process.env.RV_ORIGIN)hints.origin=process.env.RV_ORIGIN;else if(hints.cert)hints.origin='https://192.168.137.1:8787';
 if(process.env.RV_BIND)hints.bind=process.env.RV_BIND;
 if(process.env.RV_BACKUPS)hints.backups=process.env.RV_BACKUPS;
 return {programs,databases,hints};
}
function list(c){
 const p=path.join(c.backups,'SM-points');if(!fs.existsSync(p))return [];
 return fs.readdirSync(clean(p)).filter(n=>/^[0-9a-f-]{36}$/.test(n)).flatMap(n=>{try{const dir=path.join(p,n),m=json(clean(path.join(dir,'point.json')));return [{dir,date:m.date,version:m.version,kind:m.kind,size:m.size}];}catch{return [];}}).sort((a,b)=>b.date.localeCompare(a.date));
}
export async function run(root,op,a={}){
 root=clean(root);need(path.dirname(root)!==root,'Выберите папку внутри диска.');
 need(process.versions.node.split('.')[0]==='24','Требуется Node.js 24 LTS.');
 fs.mkdirSync(root,{recursive:true});
 const cfgdir=clean(path.join(root,'Config'));fs.mkdirSync(cfgdir,{recursive:true});
 const stateDir=path.join(cfgdir,'SM-Dispatcher');privateDir(stateDir);
 const cfg=path.join(stateDir,'sm.json'),journal=path.join(stateDir,'operation.json');
 const lock=new DatabaseSync(clean(path.join(stateDir,'dispatcher-lock.sqlite')));
 try{
 try{lock.exec('BEGIN EXCLUSIVE');}catch{throw Error('Другая операция Диспетчера ещё выполняется.');}
 let c=fs.existsSync(cfg)?json(clean(cfg)):defaults(root);
 need(c.format===1,'Неизвестная версия конфигурации.');
 function init(){for(const n of dirs.filter(k=>k!=='Program')){
 const p=clean(path.join(root,n));if(['Data','Backups','Temp'].includes(n))privateDir(p);else fs.mkdirSync(p,{recursive:true});}}
 function log(text){const dir=clean(path.join(root,'Logs'));fs.mkdirSync(dir,{recursive:true});const f=clean(path.join(dir,'dispatcher.log'));if(fs.existsSync(f)&&fs.statSync(f).size>(c.logKiB||512)*1024)fs.renameSync(f,clean(f+'.1'));fs.appendFileSync(f,new Date().toISOString()+' '+text+'\n');}
 async function rollback(j){
   const {old,next,work,saved}=j;need(inside(path.join(root,'Temp'),clean(work))&&path.dirname(work)===path.join(root,'Temp','SM-operations'),'Некорректный журнал.');
   if(j.phase==='prepared'){
     if(j.resume&&!await command(root,'ping'))await start(root,old);
     fs.rmSync(work,{recursive:true,force:true});fs.unlinkSync(journal);return;
   }
   await stop(root,next);
   if(saved){point(saved);lease(old.data,()=>recoverDB(saved,old.data));}
   const parked=path.join(work,'previous');
   if(fs.existsSync(parked)||(!j.hadTarget&&fs.existsSync(next.program))){
     if(fs.existsSync(next.program)){need(fs.existsSync(path.join(next.program,'.sm-'+j.id)),'Целевая папка изменилась. Требуется ручная проверка.');fs.renameSync(next.program,path.join(work,'rejected-'+randomUUID()));}
     if(fs.existsSync(parked))fs.renameSync(parked,next.program);
   }
   atomic(cfg,old);
   if(!old.version && !j.saved && fs.existsSync(path.join(next.data,'core.sqlite'))){lease(next.data,()=>{for(const name of ['core.sqlite','core.sqlite-wal','core.sqlite-shm','operation.key','setup-code.txt']){const f=clean(path.join(next.data,name));if(fs.existsSync(f))fs.renameSync(f,path.join(work,'first-'+name));}});}
   if(old.version){verify(old.program,old.version);if(j.resume)await start(root,old);}
   fs.unlinkSync(journal);log('Восстановлено предыдущее состояние.');
 }
 if(fs.existsSync(journal)){
   const j=json(clean(journal));
   if(j.committed){if(!await command(root,'ping'))await start(root,j.next,true);if(await command(root,'ping'))need(await command(root,'open'),'Не удалось открыть доступ.');fs.unlinkSync(journal);}
   else if(op==='repair'||op==='recover'){await rollback(j);return {message:'Предыдущее состояние восстановлено.'};}
   else return {pending:true,message:'Обнаружена незавершённая операция. Нажмите «Исправить» для восстановления.',config:c};
 }
 if(op==='recover')return {message:'Незавершённых операций нет.'};
 if(op==='database'){
   const dir=clean(a.folder),d=inspect(path.join(dir,'core.sqlite'),true);
   return {path:dir,name:d.name,staff:d.staff,schema:d.schema,test:/test|тест/i.test(path.basename(dir))};
 }
 if(op==='folder')return {version:identify(clean(a.folder)),product:profile.name};
 if(op==='discover')return discover(root);
 if(op==='archive')return {version:unpack(a.zip),product:profile.name};
 if(op==='points')return {points:list(c).map(p=>{try{point(p.dir);return {...p,verified:true};}catch{return {...p,verified:false};}})};
 if(op==='inspect'||op==='diagnose'){
   const owned=await command(root,'ping');let health=null,db=null,issues=[];
   if(c.version){
    try{verify(c.program,c.version);validateNet(c);space(root,0);fs.accessSync(c.data,fs.constants.W_OK);fs.accessSync(c.backups,fs.constants.W_OK);}catch(e){issues.push(e.message);}
    if(op==='diagnose')for(const item of list(c)){try{point(item.dir);}catch{issues.push('Обнаружена повреждённая резервная копия.');break;}}
    try{db=inspect(path.join(c.data,'core.sqlite'),op==='diagnose');}catch{issues.push('Проверка базы не пройдена.');}
    try{health=await status(c);}catch{if(owned)issues.push('Адрес или TLS не подтверждён.');else try{await freePort(c);}catch(e){issues.push(e.message);}}
   }
   let firewall='Требуется проверка с устройства в локальной сети.';
   if(op==='diagnose'&&process.platform==='win32')try{
    const script=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await promisify(execFile)(script,['-NoProfile','-NonInteractive','-Command',"(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object Enabled | Measure-Object).Count"],{timeout:8000,windowsHide:true});
    if(/^\d+$/.test(stdout.trim()))firewall='Активных профилей защиты: '+stdout.trim()+'. Доступ с телефона проверяется отдельно.';
   }catch{firewall='Windows не предоставила сведения о брандмауэре.';}
   return {firewall,config:c,state:owned?'Под управлением':health?'Внешний сервер':'Остановлен',message:issues.join(' ')||'Проверки завершены.',lastBackup:list(c)[0]?.date||'',schema:db?.schema,staff:db?.staff,health:health?.version||'',issues};
 }
 if(op==='settings'||op==='adopt'){
   const next={...c};for(const k of ['program','data','backups','cert','key','bind','origin','keep','hours','logKiB'])if(a[k]!==undefined)next[k]=a[k];
   check(root,next);init();
   if(op==='adopt'){need(!c.version,'Установка уже подключена.');next.version=identify(next.program);const existing=inspect(path.join(next.data,'core.sqlite'),true);need(existing.schema===profile.releases[next.version].schema,'Версия программы несовместима с выбранной базой.');need(existing.venue,'У выбранной базы нет заведения.');}
   else if(c.version){need(next.program===c.program&&next.data===c.data,'Рабочая программа и база уже подключены.');}
   privateDir(clean(next.backups));
   const running=await command(root,'ping');if(running){await stop(root,c);try{await start(root,next);}catch(e){await start(root,c);throw e;}}
   atomic(cfg,next);log('Сохранены настройки.');return {config:next,message:'Настройки сохранены.'};
 }
 if(op==='repair'){init();return {message:'Служебные каталоги проверены.'};}
 if(op==='start'||op==='restart'||op==='stop'){
   need(c.version,'Сначала подключите программу.');if(op!=='start')await stop(root,c);
   if(op!=='stop'){verify(c.program,c.version);await start(root,c);}return {message:'Команда выполнена.'};
 }
 if(op==='backup'||op==='scheduled'){
   need(c.version,'Программа ещё не установлена.');
   if(op==='scheduled'&&Date.now()-Date.parse(list(c)[0]?.date||'1970-01-01')<c.hours*3600000)return {message:'Копирование пока не требуется.'};
   // VACUUM INTO takes a consistent snapshot while the product is online.
   const dir=makePoint(c,op==='scheduled'?'Автоматическая':'Ручная');point(dir);
   const ordinary=list(c).filter(p=>['Автоматическая','Ручная'].includes(p.kind));
   for(const p of ordinary.slice(c.keep))fs.rmSync(clean(p.dir),{recursive:true});
   log('Проверенная копия создана.');return {message:'Проверенная копия создана.',dir};
 }
 if(op==='export'||op==='import'){
   const from=clean(a.from),m=point(from);need(m.venue===inspect(path.join(c.data,'core.sqlite')).venue,'Копия другого заведения.');
   const dest=op==='export'?clean(a.to):path.join(c.backups,'SM-points');fs.mkdirSync(clean(dest),{recursive:true});const target=path.join(dest,randomUUID());need(!inside(from,target),'Выберите другой каталог.');
   privateDir(target);try{copyProgram(path.join(from,'Program'),path.join(target,'Program'),m.version);
   for(const n of ['copy.sqlite','operation.key'])if(fs.existsSync(path.join(from,n)))fs.copyFileSync(clean(path.join(from,n)),path.join(target,n));
   atomic(path.join(target,'point.json'),{...m,config:c});point(target);}catch(e){fs.rmSync(target,{recursive:true});throw e;}
   return {dir:target,message:'Копия проверена.'};
 }
 need(['install','update','restore'].includes(op),'Неизвестная команда.');
 need(op==='install'?!c.version:!!c.version,'Выберите подходящую операцию установки.');
 check(root,c);init();
 const restore=op==='restore'?clean(a.from):null;
 const v=restore?point(restore).version:a.folder?identify(clean(a.folder)):unpack(a.zip);
 if(op==='update')need(Object.keys(profile.releases).indexOf(v)>Object.keys(profile.releases).indexOf(c.version),'Обновление должно быть новее установленной версии.');
 if(!c.version)privateDir(c.data);
 const next={...c,version:v,program:path.join(root,'Program'),lastUpdate:new Date().toISOString()};check(root,next);
 if(!c.version){need(!fs.existsSync(c.data)||fs.readdirSync(c.data).filter(n=>n!=='instance.lock.sqlite').length===0,'Обнаружена существующая база. Подключите её явно.');
 const d=discover(root);need(a.confirmFresh||!d.databases.length,'Обнаружены базы. Подтвердите отдельную чистую установку.');}
 const hadTarget=fs.existsSync(next.program);
 need(!hadTarget||c.program===next.program&&c.version,'Папка Program уже занята. Подключите нужную установку.');
 const temp=path.join(root,'Temp','SM-operations');privateDir(temp);
 const work=fs.mkdtempSync(path.join(temp,'install-')),stage=path.join(work,'next');
 if(restore||a.folder)copyProgram(restore?path.join(restore,'Program'):a.folder,stage,v);else unpack(a.zip,stage);
 const id=randomUUID();fs.writeFileSync(path.join(stage,'.sm-'+id),'');
 const resume=await command(root,'ping');
 // Record the old running state before the first interruption of service.
 let j={id,work,old:c,next,saved:null,resume,hadTarget,phase:'prepared'};
 atomic(journal,j);
 try{
 await stop(root,c);
 const saved=c.version?lease(c.data,()=>makePoint(c,'Перед изменением')):null;
 const before=saved?inspect(path.join(saved,'copy.sqlite')):null;
 if(restore)need(before.venue===point(restore).venue,'Копия другого заведения.');
 j={id,work,old:c,next,saved,resume,hadTarget};atomic(journal,j);
 if(hadTarget)fs.renameSync(next.program,path.join(work,'previous'));
 fs.renameSync(stage,next.program);
 if(restore)lease(c.data,()=>recoverDB(restore,c.data,true));
 const r=await start(root,next,true);const after=inspect(path.join(next.data,'core.sqlite'),true);
 need(after.schema===(v==='0.1.0'?1:2)&&r.configured===!!after.venue,'Рабочая база не подтверждена.');
 if(before&&!restore)need(before.venue===after.venue&&before.identity===after.identity,'Учётные записи не прошли сверку.');
 atomic(cfg,next);atomic(journal,{...j,committed:true});need(await command(root,'open'),'Открытие сервера не подтверждено. Нажмите «Исправить».');fs.unlinkSync(journal);
 // Preserve originals that contain files outside the reviewed distribution.
 const previous=path.join(work,'previous');
 if(fs.existsSync(previous)){
 const known=profile.releases[c.version].files;
 const extra=fs.readdirSync(previous,{recursive:true}).some(n=>{const k=String(n).split(path.sep).join('/');return !fs.lstatSync(path.join(previous,n)).isDirectory()&&!Object.hasOwn(known,k)&&!/^\.sm-[\da-f-]{36}$/.test(k);});
 if(extra)fs.renameSync(previous,path.join(root,'Temp','сохранено-'+id));
 }
 fs.rmSync(work,{recursive:true});log('Проверена версия '+v);return {message:'Установлена и проверена версия '+v,config:next};
 }catch(e){if(j&&fs.existsSync(journal)&&!json(journal).committed)await rollback(j);else if(!j&&resume)await start(root,c);throw e;}
 }finally{lock.close();}
}
