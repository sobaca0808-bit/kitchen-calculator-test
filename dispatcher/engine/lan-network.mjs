// Read-only adapter detection and private IPv4 scope. Never change routing, VPN or firewall.
import os from 'node:os';
import net from 'node:net';
import {execFileSync} from 'node:child_process';
import {need} from './files.mjs';
const vpnName=/vpn|wintun|wireguard|\btun\b|\btap\b|tailscale|zerotier|hamachi|raytun|uboost|virtualbox|vmware|hyper-v|vethernet|loopback/i;
const int=ip=>ip.split('.').reduce((n,x)=>((n<<8)|Number(x))>>>0,0);
export const privateIPv4=ip=>net.isIPv4(ip)&&(/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip));
function maskOK(mask){if(!net.isIPv4(mask))return false;const b=int(mask).toString(2).padStart(32,'0');return /^1{8,30}0+$/.test(b)}
export function adapters(raw){
  if(raw===undefined)raw=os.networkInterfaces();
  const result=[];
  for(const [name,items] of Object.entries(raw))for(const a of items||[]){
    if(a.internal||!['IPv4',4].includes(a.family))continue;
    const candidate=privateIPv4(a.address)&&maskOK(a.netmask)&&!vpnName.test(name);
    result.push({name,ip:a.address,mask:a.netmask,mac:a.mac||'',candidate,vpn:vpnName.test(name)});
  }
  return result;
}
export function selectAdapter(ip, list=adapters()){
  const valid=list.filter(a=>a.candidate);
  if(!ip)need(valid.length===1,'Выберите сетевой адаптер: нет однозначного подходящего частного IPv4.');
  const found=ip?valid.filter(a=>a.ip===ip):valid;
  need(found.length===1,'Выбранный частный IPv4 отсутствует или неоднозначен. Проверьте подключение к роутеру.');
  return found[0];
}
export function sameAdapter(cfg,a){
  return cfg.bind===a.ip&&(!cfg.adapter||(cfg.adapter.name===a.name&&cfg.adapter.mask===a.mask&&cfg.adapter.mac===a.mac));
}
export function localPeer(peer,ip,mask){
  peer=String(peer||'').replace(/^::ffff:/,'');
  return privateIPv4(ip)&&maskOK(mask)&&privateIPv4(peer)&&((int(peer)&int(mask))>>>0)===((int(ip)&int(mask))>>>0);
}
export function proxyHints(list){
  let proxy=Object.keys(process.env).some(k=>/^(https?_proxy|all_proxy)$/i.test(k)&&process.env[k]);
  let systemProxy='Не проверено';
  if(process.platform==='win32'){
    try{
      const data=execFileSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings','/v','ProxyEnable'],{encoding:'utf8',windowsHide:true,timeout:4000});
      systemProxy=/REG_DWORD\s+0x1\b/i.test(data)?'Включён':'Выключен';
    }catch{systemProxy='Не удалось прочитать'};
  }
  return {proxyEnvironment:proxy,systemProxy,vpnAdapters:list.filter(a=>a.vpn).map(a=>a.name)};
}
