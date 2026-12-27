import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import {X509Certificate,createPrivateKey} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {localCertificate,publicCA} from '../dispatcher/engine/lan-pki.mjs';
import {adapters,selectAdapter,sameAdapter,localPeer,privateIPv4} from '../dispatcher/engine/lan-network.mjs';
import {lanQR} from '../dispatcher/engine/lan-qr.mjs';
import {activity,ensureClosed,validateLan} from './lan.mjs';
import {openStore} from '../restovector/server/db.mjs';
import {createService} from '../restovector/server/http.mjs';
const ip='192.168.0.225',mask='255.255.255.0';
const a={family:'IPv4',internal:false,address:ip,netmask:mask,mac:'00:11:22:33:44:55'};
const list=adapters({Ethernet:[a],Wintun:[{...a,address:'10.0.0.5'}],Public:[{...a,address:'8.8.8.8'}]});
const launcher=process.env.SM_TEST_LAUNCHER;
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'sm-lan-'));
test('adapter selection and LAN-only scope',()=>{
  assert.equal(selectAdapter(undefined,list).ip,ip);assert.equal(list[1].vpn,true);
  assert.throws(()=>selectAdapter('10.0.0.5',list));assert.throws(()=>selectAdapter('8.8.8.8',list));
  assert.throws(()=>selectAdapter(undefined,[...list,{...list[0],ip:'192.168.0.226'}]));
  assert.equal(sameAdapter({bind:ip,adapter:{name:'Ethernet',mask,mac:a.mac}},list[0]),true);
  assert.equal(sameAdapter({bind:ip,adapter:{name:'Other',mask,mac:a.mac}},list[0]),false);
  assert.equal(localPeer('::ffff:192.168.0.8',ip,mask),true);
  for(const peer of ['192.168.1.8','8.8.8.8','127.0.0.1','::1'])assert.equal(localPeer(peer,ip,mask),false);
  assert.equal(localPeer('192.168.0.8',ip,'0.0.0.0'),false);
  assert.equal(privateIPv4('169.254.1.2'),false);
});
test('CA, independent leaf keys, SAN, mismatch, strict verification and protected public export',()=>{
  const root=tmp();
  try{
    const first=localCertificate(root,ip,launcher),second=localCertificate(root,'192.168.0.226',launcher);
    const ca=publicCA(root),x=new X509Certificate(fs.readFileSync(first.cert)),y=new X509Certificate(fs.readFileSync(second.cert));
    assert.equal(ca.fingerprint,first.fingerprint);assert.equal(first.fingerprint,second.fingerprint);
    assert.ok(x.checkIP(ip));assert.equal(x.checkIP('192.168.0.226'),undefined);assert.ok(y.checkIP('192.168.0.226'));
    assert.equal(x.ca,false);assert.equal(new X509Certificate(Buffer.from(ca.der,'base64')).ca,true);
    assert.notEqual(x.fingerprint256,y.fingerprint256);assert.ok(x.checkPrivateKey(createPrivateKey(fs.readFileSync(first.key))));
    assert.ok(!JSON.stringify(ca).includes('PRIVATE KEY'));
    const cfg={...first,bind:ip,origin:'https://'+ip+':8787',adapter:{name:'Ethernet',mask,mac:a.mac}};
    assert.equal(validateLan(cfg,list).ip,ip);
    assert.throws(()=>validateLan({...cfg,key:second.key},list));
    assert.throws(()=>validateLan({...cfg,origin:'https://192.168.0.226:8787'},list));
    assert.throws(()=>validateLan(cfg,[{...list[0],mask:'255.255.0.0'}]));
    if(process.platform!=='win32')assert.equal(fs.statSync(first.key).mode&0o077,0);
    // Strict RFC/chain check with independent CLI where available.
    const cafile=path.join(root,'public.pem');fs.writeFileSync(cafile,ca.cert);
    if(process.platform!=='win32')assert.match(execFileSync('openssl',['verify','-x509_strict','-purpose','sslserver','-verify_ip',ip,'-CAfile',cafile,first.cert],{encoding:'utf8'}),/: OK/);
  }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('QR dimensions and deterministic reference vector',()=>{
  const rows=lanQR('https://192.168.0.225:8787/business/');
  assert.equal(rows.length,29);assert(rows.every(r=>/^[01]{29}$/.test(r)));
  // SHA256 of matrix cross-checked against ReportLab QR version 3-L mask 0.
  assert.deepEqual(rows,fs.readFileSync(new URL('./lan-qr-reference.txt',import.meta.url),'utf8').trim().split(/\r?\n/));
  assert.throws(()=>lanQR('https://example.com/business/?secret=1'));
});
test('open shifts and orders gate changes, closed state permits',()=>{
  const root=tmp(),store=openStore(root);
  try{
    assert.deepEqual(activity(store.db),{shifts:0,orders:0});
    ensureClosed(activity(store.db));assert.throws(()=>ensureClosed({shifts:1,orders:0}),/открытых смен 1/);
    assert.throws(()=>ensureClosed({shifts:0,orders:1}),/незакрытых заказов 1/);
  }finally{store.close();fs.rmSync(root,{recursive:true,force:true})}
});
test('HTTPS requires trusted CA, rejects wrong IP and denies out-of-scope requests',async()=>{
  const root=tmp(),store=openStore(path.join(root,'Data')),leaf=localCertificate(root,ip,launcher);
  const ca=publicCA(root).cert;
  const server=createService(store,{origin:'https://'+ip+':8787',tls:{cert:fs.readFileSync(leaf.cert),key:fs.readFileSync(leaf.key)},peerAllowed:peer=>localPeer(peer,ip,mask)});
  try{
    await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
    const port=server.address().port;
    const call=(cert,host=ip)=>new Promise((resolve,reject)=>{
      const req=https.get({hostname:'127.0.0.1',port,ca:cert,headers:{Host:ip+':8787'},checkServerIdentity:(_,c)=>httpsIdentity(host,c)},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))});
      req.on('error',reject);req.setTimeout(3000,()=>req.destroy(Error('timeout')));
    });
    const httpsIdentity=(host,c)=>{const x=new X509Certificate(c.raw);if(!x.checkIP(host))return Error('wrong SAN')};
    await assert.rejects(call(undefined));await assert.rejects(call(ca,'192.168.0.226'),/wrong SAN/);
    assert.equal(await call(ca),403);
  }finally{await server.drain();store.close();fs.rmSync(root,{recursive:true,force:true})}
});
