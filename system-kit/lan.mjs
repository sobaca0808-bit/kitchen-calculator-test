import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import dns from 'node:dns/promises';
import {X509Certificate} from 'node:crypto';
import {validateNet} from '../dispatcher/engine/process.mjs';
import {atomic} from '../dispatcher/engine/files.mjs';

// The owner selects a certificate trusted by the venue devices. Never expose an HTTP login to the LAN.
export async function configureLan(root,certFile,keyFile,port){
  const cert=new X509Certificate(fs.readFileSync(certFile));
  const addresses=Object.values(os.networkInterfaces()).flat().filter(a=>!a.internal && a.family==='IPv4').map(a=>a.address);
  const names=(cert.subjectAltName||'').split(', ').map(n=>n.replace(/^(IP Address:|DNS:)/,''));
  for(const name of names){
    if(!/^[a-zA-Z0-9.-]+$/.test(name))continue;
    const ips=net.isIP(name)?[name]:await dns.lookup(name,{all:true}).then(r=>r.map(a=>a.address),()=>[]);
    const bind=ips.find(ip=>addresses.includes(ip));
    if(!bind)continue;
    const config={bind,origin:'https://'+name+':'+port,cert:path.resolve(certFile),key:path.resolve(keyFile)};
    validateNet(config);
    atomic(path.join(root,'lan.json'),config);return config.origin;
  }
  throw Error('В сертификате требуется DNS-имя или IPv4-адрес этого компьютера в локальной сети.');
}
