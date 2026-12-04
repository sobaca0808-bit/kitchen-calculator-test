import {resolve,join} from 'node:path';
import {mkdirSync,existsSync,writeFileSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {secret,openStore,need} from './store.mjs';
import {addAdmin} from './admin.mjs';
import {config,address} from './server.mjs';
import {backup,restore} from './backup.mjs';
import {provision} from './provision.mjs';
if(process.platform!=='win32')process.umask(0o077);
const env=process.env.SM_ENV||'test',dir=resolve(process.env.SM_DATA||'data-'+env);
export function initialize(dir,environment,ports,origins){
  const [adminPort,apiPort,appPort]=ports;
  need(new Set(ports).size===3&&ports.every(n=>Number.isInteger(n)&&n>=1024&&n<=65535));
  const [adminOrigin,apiOrigin,appOrigin]=origins.map(address);need(new Set([adminOrigin,apiOrigin,appOrigin]).size===3);
  const c={environment,adminPort,apiPort,appPort,adminOrigin,apiOrigin,appOrigin};
  need(!existsSync(join(dir,'config.json')),409,'ALREADY_CONFIGURED');mkdirSync(dir,{recursive:true,mode:0o700});
  const s=openStore(dir,environment,{create:true});try{
    const password=secret(),owner=addAdmin(s,'owner',password,'owner');writeFileSync(join(dir,'config.json'),JSON.stringify(c,null,2),{flag:'wx',mode:0o600});
    return {password,...owner};
  }finally{s.db.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [action,arg]=process.argv.slice(2);
  try{
    if(action==='init'){
      const base=env==='test'?8421:8431,ports=[base,base+1,base+2],origins=ports.map(p=>'http://127.0.0.1:'+p);
      const admin=initialize(dir,env,ports,origins);console.log('Сохраните в менеджере паролей. Имя: owner\nПароль:',admin.password,'\nСекрет для приложения TOTP:',admin.otp,'\nОдноразовые резервные коды:',admin.recovery.join(' '));
    }else if(action==='restore'){need(arg);restore(resolve(arg),dir,env,process.env.SM_BACKUP_PASSWORD,process.env.SM_KEY_PASSWORD);console.log('Копия восстановлена. Выполните provision.')}
    else{
      const c=config(),s=openStore(dir,env);
      try{
        if(action==='provision')console.log('Локальный клиент готов:',provision(s,c,process.env.SM_TEMPLATE));
        else if(action==='backup'){need(arg);console.log(backup(s,resolve(arg),process.env.SM_BACKUP_PASSWORD,process.env.SM_KEY_PASSWORD))}
        else if(action==='rotate'){const kid=s.prepareKey();provision(s,c,process.env.SM_TEMPLATE);console.log('Новый открытый ключ подготовлен. После доставки доверия включите его командой activate-key',kid)}
        else if(action==='activate-key'){s.activateKey(arg);console.log('Новые разрешения подписываются выбранным ключом.')}
        else if(['freeze','resume-writes'].includes(action)){s.run("insert or replace into meta values('frozen',?)",action==='freeze'?'1':'0');s.audit('owner-cli',action);console.log(action==='freeze'?'Запись остановлена для переноса.':'Запись разрешена на этом экземпляре.')}
        else if(action==='health'){console.log('SQLite:',s.first('pragma quick_check').quick_check,'; API:',(await (await fetch(c.apiOrigin+'/v1/health',{signal:AbortSignal.timeout(3000)})).json()).status)}
        else if(action==='passport')console.log(readFileSync(new URL('./build-info.json',import.meta.url),'utf8'));
        else throw Error('Команды: init, provision, health, backup, restore, freeze, resume-writes, rotate, activate-key, passport');
      }finally{s.db.close()}
    }
  }catch(e){console.error('Операция не выполнена:',e.code||e.message);process.exitCode=1}
}
