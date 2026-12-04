import {createHash,randomUUID} from 'node:crypto';
import {createWriteStream,createReadStream} from 'node:fs';
import {mkdir,link,unlink,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {need} from './store.mjs';

export const maxArchive=96*1024*1024;
export async function upload(s,req,product,actor){
  need(s.first('select id from products where id=?',product),404);
  need(req.headers['content-type']==='application/zip',415);
  const declared=Number(req.headers['content-length']);need(Number.isSafeInteger(declared)&&declared>=4&&declared<=maxArchive,413);
  const dir=join(s.dir,'artifacts');await mkdir(dir,{recursive:true,mode:0o700});
  const tmp=join(dir,randomUUID()+'.upload'),hash=createHash('sha256');let size=0,prefix=Buffer.alloc(0);
  const inspect=new Transform({transform(chunk,_,done){
    size+=chunk.length;
    if(size>declared)return done(Error('size'));
    if(prefix.length<4)prefix=Buffer.concat([prefix,chunk.subarray(0,4-prefix.length)]);
    hash.update(chunk);done(null,chunk);
  }});
  try{
    await pipeline(req,inspect,createWriteStream(tmp,{flags:'wx',mode:0o600}));
    need(size===declared&&prefix.equals(Buffer.from([0x50,0x4b,3,4])),400,'ARCHIVE');
    const sha256=hash.digest('hex');try{await link(tmp,join(dir,sha256))}catch(e){if(e.code!=='EEXIST')throw e}
    s.run('insert or ignore into artifacts values(?,?,?,?)',product,sha256,size,s.clock());s.audit(actor,'archive.upload',product);return {sha256,size};
  }finally{await unlink(tmp).catch(()=>{})}
}
export async function download(s,req,res,body){
  const sha=body.data?.sha256;need(typeof sha==='string'&&/^[0-9a-f]{64}$/.test(sha));
  const result=s.client('download',body);const file=join(s.dir,'artifacts',result.sha256);
  const {size}=await stat(file);need(size===result.size,409,'ARCHIVE');
  res.writeHead(200,{'Content-Type':'application/zip','Content-Length':size,'Content-Disposition':'attachment; filename="SM-update.zip"'});
  await pipeline(createReadStream(file),res);
}
