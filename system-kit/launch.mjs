import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {fileURLToPath} from 'node:url';
import {privateDir,json,clean} from '../dispatcher/engine/files.mjs';
import {start,stop,command,status} from '../dispatcher/engine/process.mjs';
const program=fileURLToPath(new URL('../restovector/',import.meta.url));
async function main(){
  const launcher=fileURLToPath(new URL('../Sintez-Mery.exe',import.meta.url));
  const root=clean(process.env.SM_SYSTEM_ROOT || path.join(process.env.LOCALAPPDATA,'SintezMery','System-1'));
  privateDir(root,launcher);
  privateDir(path.join(root,'Config','SM-Dispatcher'),launcher);
  const configFile=path.join(root,'network.json');
  if(!fs.existsSync(configFile)){
    const probe=net.createServer();
    await new Promise((ok,fail)=>probe.once('error',fail).listen(0,'127.0.0.1',ok));
    const port=probe.address().port;
    await new Promise(ok=>probe.close(ok));
    // An exclusive create also protects the stable browser origin on simultaneous first launches.
    try{fs.writeFileSync(configFile,JSON.stringify({origin:'http://127.0.0.1:'+port,bind:'127.0.0.1'}),{flag:'wx',mode:0o600})}
    catch(e){if(e.code!=='EEXIST')throw e}
  }
  const network=json(configFile),config={...network,version:'1.0.0',program,data:path.join(root,'Data'),backups:path.join(root,'Backups')};
  process.env.SM_SYSTEM_ROOT=root;
  process.env.SM_SYSTEM_BUREAU=fileURLToPath(new URL('../Bureau/',import.meta.url));
  const action=process.argv[2]||'open';
  if(action==='stop'){await stop(root,config);console.log('Службы остановлены.')}
  else if(action==='lan-off'){
    if(await command(root,'ping'))throw Error('Сначала остановите службы.');
    fs.rmSync(path.join(root,'lan.json'),{force:true});
  }
  else if(action==='lan'){
    if(await command(root,'ping'))throw Error('Сначала завершите работу сотрудников и остановите службы.');
    const {configureLan}=await import('./lan.mjs');
    console.log(await configureLan(root,process.argv[3],process.argv[4],new URL(network.origin).port));
  }
  else if(action==='status'){console.log(JSON.stringify({running:await command(root,'ping'),origin:network.origin}))}
  else if(action==='open'){
    await start(root,config);
    if((await status(config)).version!==config.version)throw Error('Службы не подтвердили готовность.');
    console.log(config.origin+'/bureau/');
  }else throw Error('Неизвестная команда.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
