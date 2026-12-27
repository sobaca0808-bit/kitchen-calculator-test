import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {privateDir,json,clean} from '../dispatcher/engine/files.mjs';
import {start,command,status} from '../dispatcher/engine/process.mjs';
import {changeLan,lanStatus,diagnoseLan,safeStop} from './lan.mjs';
const program=fileURLToPath(new URL('../restovector/',import.meta.url));
async function main(){
  const launcher=fileURLToPath(new URL('../Sintez-Mery.exe',import.meta.url));
  const root=clean(process.env.SM_SYSTEM_ROOT || path.join(process.env.LOCALAPPDATA,'SintezMery','System-1'));
  privateDir(root,launcher);
  privateDir(path.join(root,'Config','SM-Dispatcher'),launcher);
  // Serialize all local launch/configuration actions across Dispatcher windows.
  const mutex=new DatabaseSync(path.join(root,'Config','SM-Dispatcher','launch.lock.sqlite'));
  try{
    mutex.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
    const configFile=path.join(root,'network.json');
    if(!fs.existsSync(configFile)){
      const probe=net.createServer();
      await new Promise((ok,fail)=>probe.once('error',fail).listen(0,'127.0.0.1',ok));
      const port=probe.address().port;
      await new Promise(ok=>probe.close(ok));
      try{fs.writeFileSync(configFile,JSON.stringify({origin:'http://127.0.0.1:'+port,bind:'127.0.0.1'}),{flag:'wx',mode:0o600})}
      catch(e){if(e.code!=='EEXIST')throw e}
    }
    const network=json(configFile),config={...network,version:'1.0.0',program,data:path.join(root,'Data'),backups:path.join(root,'Backups')};
    process.env.SM_SYSTEM_ROOT=root;
    process.env.SM_SYSTEM_BUREAU=fileURLToPath(new URL('../Bureau/',import.meta.url));
    const action=process.argv[2]||'open';
    if(action==='stop'){await safeStop(root,config);console.log('Службы остановлены.')}
    else if(action==='lan-status'){console.log(JSON.stringify(await lanStatus(root,config)))}
    else if(action==='lan-diagnose'){console.log(JSON.stringify(await diagnoseLan(root,config)))}
    else if(action==='lan-auto'||action==='lan-restore'||action==='lan-off'){
      const mode={'lan-auto':'enable','lan-restore':'restore','lan-off':'off'}[action];
      console.log(JSON.stringify(await changeLan(root,config,launcher,mode,{ip:process.argv[3]})));
    }
    else if(action==='lan'){
      // Compatibility with the previously supported operator-supplied certificate.
      const {selectAdapter,adapters}=await import('../dispatcher/engine/lan-network.mjs');
      const {X509Certificate}=await import('node:crypto');
      const cert=process.argv[3],key=process.argv[4],x=new X509Certificate(fs.readFileSync(clean(cert)));
      const a=adapters().find(a=>a.candidate&&x.checkIP(a.ip));
      if(!a)throw Error('В сертификате требуется частный IPv4 этого компьютера.');
      const result=await changeLan(root,config,launcher,'enable',{ip:selectAdapter(a.ip).ip,cert,key});
      console.log(new URL(result.url).origin);
    }
    else if(action==='status'){console.log(JSON.stringify({running:await command(root,'ping'),origin:network.origin}))}
    else if(action==='open'){
      await start(root,config);
      if((await status(config)).version!==config.version)throw Error('Службы не подтвердили готовность.');
      console.log(config.origin+'/bureau/');
    }else throw Error('Неизвестная команда.');
    mutex.exec('COMMIT');
  }finally{mutex.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
