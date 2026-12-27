// Local installation CA and server certificates. No external service or custom cryptography:
// DER encoding only; signing and random generation are provided by Node/OpenSSL.
import {generateKeyPairSync, randomBytes, sign, createHash, X509Certificate, createPrivateKey, createPublicKey} from 'node:crypto';
import {fs,path,atomic,json,clean,privateDir,need,randomUUID} from './files.mjs';
const join=(...b)=>Buffer.concat(b);
const tlv=(tag,b)=>{b=Buffer.from(b);let n=b.length,len=[];while(n){len.unshift(n&255);n>>>=8}return join(Buffer.from([tag,...(b.length<128?[b.length]:[128|len.length,...len])]),b)};
const seq=(...b)=>tlv(0x30,join(...b)), set=(...b)=>tlv(0x31,join(...b));
const oid=(s)=>{const a=s.split('.').map(Number),out=[];for(let n of [a[0]*40+a[1],...a.slice(2)]){const p=[n&127];while(n>=128){n>>>=7;p.unshift((n&127)|128)}out.push(...p)}return tlv(6,out)};
const integer=(b)=>{b=Buffer.from(b);while(b.length>1&&b[0]===0&&!(b[1]&128))b=b.subarray(1);return tlv(2,b[0]&128?join(Buffer.from([0]),b):b)};
const bool=tlv(1,[255]), nul=tlv(5,[]), alg=seq(oid('1.2.840.113549.1.1.11'),nul);
const bit=(b,unused=0)=>tlv(3,join(Buffer.from([unused]),Buffer.from(b)));
const name=(s)=>seq(set(seq(oid('2.5.4.3'),tlv(12,Buffer.from(s)))));
const time=(d)=>tlv(24,Buffer.from(d.toISOString().replace(/[-:T]/g,'').slice(0,14)+'Z'));
const ext=(id,critical,value)=>seq(oid(id),...(critical?[bool]:[]),tlv(4,value));
const day=86400000;
function issue({subject,issuer,publicKey,signer,from,to,ip}){
  const keyId=k=>createHash('sha1').update(k.export({type:'pkcs1',format:'der'})).digest();
  const extensions=ip ? [
    ext('2.5.29.19',true,seq()),
    ext('2.5.29.15',true,bit([0xa0],5)), // digitalSignature + keyEncipherment
    ext('2.5.29.37',false,seq(oid('1.3.6.1.5.5.7.3.1'))),
    ext('2.5.29.17',false,seq(tlv(0x87,ip.split('.').map(Number))))
  ] : [
    ext('2.5.29.19',true,seq(bool,integer([0]))),
    ext('2.5.29.15',true,bit([0x06],1)) // keyCertSign + cRLSign
  ];
  extensions.push(ext('2.5.29.14',false,tlv(4,keyId(publicKey))),ext('2.5.29.35',false,seq(tlv(0x80,keyId(createPublicKey(signer))))));
  const serial=randomBytes(16);serial[0]=(serial[0]&127)|1;
  const tbs=seq(tlv(0xa0,integer([2])),integer(serial),alg,name(issuer),seq(time(from),time(to)),name(subject),
    publicKey.export({type:'spki',format:'der'}),tlv(0xa3,seq(...extensions)));
  const der=seq(tbs,alg,bit(sign('sha256',tbs,signer)));
  return '-----BEGIN CERTIFICATE-----\n'+der.toString('base64').match(/.{1,64}/g).join('\n')+'\n-----END CERTIFICATE-----\n';
}
const pair=()=>generateKeyPairSync('rsa',{modulusLength:2048,publicExponent:65537});
const pemKey=k=>k.export({format:'pem',type:'pkcs8'});
const matches=(cert,key)=>cert.publicKey.export({type:'spki',format:'der'}).equals(createPublicKey(key).export({type:'spki',format:'der'}));
const valid=(cert,minimum=0)=>Date.now()>=Date.parse(cert.validFrom)&&Date.now()+minimum<Date.parse(cert.validTo);
export function publicCA(root){
  const file=clean(path.join(root,'Certificates','LAN','ca.json'));
  if(!fs.existsSync(file))return null;
  const {cert}=json(file),x=new X509Certificate(cert);
  return {fingerprint:x.fingerprint256,expires:x.validTo,der:x.raw.toString('base64'),cert};
}
export function localCertificate(root,ip,launcher){
  const base=path.join(root,'Certificates'),dir=path.join(base,'LAN');
  for(const d of [base,dir]){privateDir(d,launcher);if(process.platform!=='win32')need((fs.statSync(d).mode&0o077)===0,'Недостаточно строгие права каталога сертификатов.')}
  const caFile=clean(path.join(dir,'ca.json'));let ca;
  if(fs.existsSync(caFile)){
    ca=json(caFile);const x=new X509Certificate(ca.cert);
    need(x.ca&&x.verify(x.publicKey)&&matches(x,ca.key)&&valid(x,8*day),'Корневой сертификат недействителен или скоро истечёт. Требуется отдельная смена доверия на устройствах.');
  }else{
    const p=pair(),cn='SM LAN '+randomUUID();
    ca={cn,cert:issue({subject:cn,issuer:cn,publicKey:p.publicKey,signer:p.privateKey,from:new Date(Date.now()-day),to:new Date(Date.now()+3650*day)}),key:pemKey(p.privateKey)};
    atomic(caFile,ca);
  }
  const caX=new X509Certificate(ca.cert),leaf=pair(),slot=randomUUID();
  const certificate=issue({subject:ip,issuer:ca.cn,publicKey:leaf.publicKey,signer:createPrivateKey(ca.key),from:new Date(Date.now()-day),
    to:new Date(Math.min(Date.now()+365*day,Date.parse(caX.validTo)-day)),ip});
  const x=new X509Certificate(certificate);
  need(!x.ca&&x.checkIP(ip)&&x.verify(caX.publicKey)&&matches(x,leaf.privateKey)&&valid(x),'Созданный сертификат не прошёл самопроверку.');
  const cert=path.join(dir,slot+'.pem'),key=path.join(dir,slot+'-key.pem');
  // Unique immutable filenames; the configuration is committed only after complete validation.
  fs.writeFileSync(cert,certificate+ca.cert,{mode:0o600,flag:'wx'});
  fs.writeFileSync(key,pemKey(leaf.privateKey),{mode:0o600,flag:'wx'});
  return {cert,key,ca:caFile,fingerprint:caX.fingerprint256,expires:x.validTo};
}
