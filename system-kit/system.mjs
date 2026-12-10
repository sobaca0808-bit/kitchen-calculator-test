// The private educational installation has its own issuer, in the test trust domain.
// Nothing here opens or modifies production licenses or previous restaurant databases.
import fs from 'node:fs';
import path from 'node:path';
import {generateKeyPairSync,createPublicKey,sign} from 'node:crypto';
import {openStore, digest, secret, transaction} from '../licensing/store.mjs';
import {addAdmin} from '../licensing/admin.mjs';
import {listeners} from '../licensing/server.mjs';
import {checkPermit} from '../licensing/sdk/license.mjs';

const product='restovector';
function provision(dir,features){
  if(fs.existsSync(dir))return;
  const tmp=fs.mkdtempSync(dir+'-');
  try{
    const center=openStore(tmp,'test',{create:true});
    try{
      const password=secret(),admin=addAdmin(center,'owner',password,'owner');
      const code=transaction(center.db,()=>{
        center.plan(product,{trialDays:30,offlineDays:7,devices:1,seats:50,features});
        const owner=center.owner('Учебное заведение');
        center.issue(owner.id,product,'trial');
        return owner.code;
      });
      const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
      fs.writeFileSync(path.join(tmp,'installation.pem'),pair.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
      fs.writeFileSync(path.join(tmp,'activation.txt'),code,{mode:0o600});
      fs.writeFileSync(path.join(tmp,'owner.txt'),['Центр лицензирования · owner',password,'TOTP',admin.otp,'Коды восстановления',...admin.recovery].join('\r\n'),{mode:0o600});
    }finally{center.db.close()}
    fs.renameSync(tmp,dir);
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
export async function openSystem({bureau,root,features}){
  const metadata=JSON.parse(fs.readFileSync(path.join(bureau,'pwa-version.json')));
  if(metadata.target!=='system')throw Error('Требуется комплект единой системы.');
  const dir=path.join(root,'Licensing');
  provision(dir,features);
  const c=openStore(dir,'test');
  const adminConfig={dir,environment:'test',adminOrigin:'',apiOrigin:'',appOrigin:''};
  const {admin}=listeners(c,adminConfig);
  let timer;
  try{
    const pem=fs.readFileSync(path.join(dir,'installation.pem'));
    const {x,y}=createPublicKey(pem).export({format:'jwk'}),key={kty:'EC',crv:'P-256',x,y};
    const thumb=digest(JSON.stringify(key));
    let claims=null;
    async function renew(){
      const codeFile=path.join(dir,'activation.txt');
      const device=c.first('select id from devices where thumb=?',thumb)?.id||'';
      const action=device?'refresh':'activate',data=device?{}:{code:fs.readFileSync(codeFile,'utf8')};
      const {id,nonce}=c.challenge();
      const signature=sign('sha256',Buffer.from(JSON.stringify([1,'test',action,product,device,id,nonce,data])),{key:pem,dsaEncoding:'ieee-p1363'}).toString('base64url');
      const result=c.client(action,{key,id,device,product,data,signature});
      const previous=Number(c.first("select value from meta where key='system-clock'")?.value||0);
      const verified=await checkPermit(result.permit,{environment:'test',product,keys:c.trust()},{id:result.device,thumb},Date.now(),previous);
      c.run("insert or replace into meta values('system-clock',?)",String(Math.max(Date.now(),previous)));
      claims=verified;
      fs.rmSync(codeFile,{force:true});
    }
    const refresh=async()=>{try{await renew()}catch{claims=null}};
    await refresh();
    timer=setInterval(refresh,30000);
    await new Promise((ok,fail)=>admin.once('error',fail).listen(0,'127.0.0.1',ok));
    adminConfig.adminOrigin='http://127.0.0.1:'+admin.address().port;
    return {bureau,assets:new Set([...Object.keys(metadata.files),'pwa-version.json']),admin:adminConfig.adminOrigin,
      permit(){return claims && Date.now()<claims.offline_until && Date.now()+60000>=claims.issued_at ? claims : null},
      access(){
        if(!this.permit())
          throw Object.assign(Error('Лицензия учебного заведения недоступна. Обратитесь к владельцу.'),{code:403});
        return claims;
      },
      close:()=>{clearInterval(timer);admin.close(()=>c.db.close())}
    };
  }catch(error){clearInterval(timer);admin.close();c.db.close();throw error}
}
