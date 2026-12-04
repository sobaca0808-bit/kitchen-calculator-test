import {randomBytes,scryptSync,createCipheriv,createDecipheriv,createPrivateKey,createPublicKey} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,writeFileSync,readFileSync,existsSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {need,digest,uid} from './store.mjs';
function seal(obj,password,purpose){
  need(typeof password==='string'&&password.length>=16,400,'PASSPHRASE');
  const salt=randomBytes(16),iv=randomBytes(12),key=scryptSync(password,salt,32,{N:65536,maxmem:128*1024*1024});
  const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('sm/1/'+purpose));
  const data=Buffer.concat([cipher.update(Buffer.isBuffer(obj)?obj:JSON.stringify(obj)),cipher.final()]);key.fill(0);
  return Buffer.concat([Buffer.from('SM01'),salt,iv,cipher.getAuthTag(),data]);
}
function unseal(b,password,purpose,raw=false){
  need(b.subarray(0,4).toString()==='SM01');const key=scryptSync(password,b.subarray(4,20),32,{N:65536,maxmem:128*1024*1024});
  const cipher=createDecipheriv('aes-256-gcm',key,b.subarray(20,32));key.fill(0);
  cipher.setAAD(Buffer.from('sm/1/'+purpose));cipher.setAuthTag(b.subarray(32,48));
  const data=Buffer.concat([cipher.update(b.subarray(48)),cipher.final()]);return raw?data:JSON.parse(data);
}
function inspect(file){
  const db=new DatabaseSync(file,{readOnly:true});
  try{need(db.prepare('pragma integrity_check').get().integrity_check==='ok'&&!db.prepare('pragma foreign_key_check').get());
    return Object.fromEntries(db.prepare("select name from sqlite_master where type='table' order by name").all().map(({name})=>{
      need(/^[a-z_]+$/.test(name));return [name,db.prepare('select count(*) n from '+name).get().n]}));
  }finally{db.close()}
}
export function backup(s,target,dataPass,keyPass){
  need(dataPass!==keyPass,400,'SEPARATE_PASSWORDS');
  mkdirSync(target,{recursive:true,mode:0o700});const temp=mkdtempSync(join(tmpdir(),'sm-snapshot-')),id=uid();
  const staging=mkdtempSync(join(target,'.creating-'));
  try{
    const path=join(temp,'center.sqlite');s.db.prepare('VACUUM INTO ?').run(path);
    const snapshot=new DatabaseSync(path,{readOnly:true});let pubs,archives;
    try{pubs=snapshot.prepare("select * from meta where key like 'pub:%'").all();archives=snapshot.prepare('select distinct sha256,size from artifacts').all()}finally{snapshot.close()}
    const keys=Object.fromEntries(pubs.map(p=>{const kid=p.key.slice(4);return [kid,readFileSync(join(s.dir,'keys',kid+'.pem'),'utf8')]}));
    mkdirSync(join(staging,'artifacts'),{mode:0o700});
    for(const {sha256,size} of archives){
      need(/^[0-9a-f]{64}$/.test(sha256));const file=readFileSync(join(s.dir,'artifacts',sha256));need(file.length===size&&digest(file)===sha256);
      writeFileSync(join(staging,'artifacts',sha256+'.sm'),seal(file,dataPass,'archive/'+id+'/'+sha256),{mode:0o600});
    }
    const data=readFileSync(path),config=JSON.parse(readFileSync(join(s.dir,'config.json')));
    writeFileSync(join(staging,'database.sm'),seal({id,config,sha256:digest(data),counts:inspect(path),data:data.toString('base64')},dataPass,'database'),{mode:0o600});
    writeFileSync(join(staging,'keys.sm'),seal({id,keys},keyPass,'keys'),{mode:0o600});
    const dest=join(resolve(target),'sm-'+s.environment+'-'+new Date().toISOString().replaceAll(':','-')+'-'+id);
    renameSync(staging,dest);s.run("insert or replace into meta values('backupAt',?)",String(s.clock()));s.audit('owner-cli','backup',id);return dest;
  }finally{rmSync(temp,{recursive:true,force:true});rmSync(staging,{recursive:true,force:true})}
}
export function restore(source,target,environment,dataPass,keyPass){
  need(!existsSync(target),409,'DESTINATION_EXISTS');const dest=resolve(target);
  const a=unseal(readFileSync(join(source,'database.sm')),dataPass,'database'),b=unseal(readFileSync(join(source,'keys.sm')),keyPass,'keys');
  need(a.id===b.id&&a.config.environment===environment,409,'ENVIRONMENT');const bytes=Buffer.from(a.data,'base64');need(digest(bytes)===a.sha256);
  mkdirSync(dirname(dest),{recursive:true});const stage=mkdtempSync(join(dirname(dest),'.restore-'+basename(dest)+'-'));
  try{
    const path=join(stage,'center.sqlite');writeFileSync(path,bytes,{mode:0o600});need(JSON.stringify(inspect(path))===JSON.stringify(a.counts));
    const db=new DatabaseSync(path);try{
      need(db.prepare("select value from meta where key='environment'").get().value===environment);
      mkdirSync(join(stage,'keys'),{mode:0o700});for(const p of db.prepare("select * from meta where key like 'pub:%'").all()){
        const kid=p.key.slice(4);need(/^[a-f0-9-]{36}$/.test(kid));const pem=b.keys[kid],pub=createPublicKey(createPrivateKey(pem)).export({format:'jwk'});need(pub.x===JSON.parse(p.value).x);
        writeFileSync(join(stage,'keys',kid+'.pem'),pem,{mode:0o600});
      }
      if(db.prepare("select name from sqlite_master where name='artifacts'").get()){
        mkdirSync(join(stage,'artifacts'),{mode:0o700});
        for(const {sha256,size} of db.prepare('select distinct sha256,size from artifacts').iterate()){
          need(/^[0-9a-f]{64}$/.test(sha256));const content=unseal(readFileSync(join(source,'artifacts',sha256+'.sm')),dataPass,'archive/'+a.id+'/'+sha256,true);
          need(content.length===size&&digest(content)===sha256);writeFileSync(join(stage,'artifacts',sha256),content,{mode:0o600});
        }
      }
      db.exec('delete from sessions; delete from challenges;');
    }finally{db.close()}
    writeFileSync(join(stage,'config.json'),JSON.stringify(a.config,null,2),{mode:0o600});renameSync(stage,dest);return a.counts;
  }finally{rmSync(stage,{recursive:true,force:true})}
}
