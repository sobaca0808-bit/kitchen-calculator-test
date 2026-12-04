const enc=new TextEncoder(), day=86400000;
export const encode=buf=>btoa(String.fromCharCode(...new Uint8Array(buf))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
export async function hash(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')}
export function requireThat(value,message){if(!value)throw Error(message)}
export async function signedClaims(token,trust,purpose){
  requireThat(typeof token==='string'&&token.length<65536,'Разрешение отсутствует.');
  const parts=token.split('.');requireThat(parts.length===2,'Формат подписи не поддерживается.');
  const c=JSON.parse(new TextDecoder().decode(decode(parts[0])));
  requireThat(c.schema===1&&c.environment===trust.environment&&c.product===trust.product&&c.purpose===purpose&&Object.hasOwn(trust.keys,c.kid),'Не удалось подтвердить назначение или ключ подписи.');
  const key=await crypto.subtle.importKey('jwk',trust.keys[c.kid],{name:'Ed25519'},false,['verify']);
  requireThat(await crypto.subtle.verify('Ed25519',key,decode(parts[1]),enc.encode(parts[0])),'Подпись не подтверждена.');
  return c;
}
export async function checkPermit(token,trust,device,now,highwater){
  const c=await signedClaims(token,trust,'permit');
  requireThat(c.installation===device.id&&c.thumb===device.thumb,'Разрешение выдано другой установке.');
  requireThat([c.issued_at,c.offline_until,c.activated_at].every(Number.isSafeInteger)&&c.activated_at<=c.issued_at&&c.offline_until>c.issued_at&&c.offline_until<=c.issued_at+7*day&&
    (c.expires_at===null||Number.isSafeInteger(c.expires_at)&&c.offline_until<=c.expires_at),'Сервер выдал несовместимые сроки.');
  requireThat(now+60000>=Math.max(c.issued_at,highwater),'Часы переведены назад. Проверьте дату и соединитесь с сервером.');
  requireThat(now<c.offline_until,'Автономный допуск закончился. Требуется проверка на сервере.');
  return c;
}
async function request(api,path,data,binary=false){
  const response=await fetch(api+'/v1/'+path,{method:data?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(binary?120000:8000),...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  if(binary&&response.ok)return response;
  const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message||'Сервис отклонил запрос.'),{code:result.error,status:response.status});return result;
}
async function stateStore(trust){
  const req=indexedDB.open('sm-permit-v1/'+trust.environment+'/'+trust.product,1);
  req.onupgradeneeded=()=>req.result.createObjectStore('installation');
  const db=await new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error)});
  return fn=>new Promise((ok,fail)=>{
    const tx=db.transaction('installation','readwrite'),st=tx.objectStore('installation'),r=st.get('self');let value;
    r.onsuccess=()=>{try{value=fn(r.result);if(value)st.put(value,'self')}catch(e){tx.abort();fail(e)}};
    tx.oncomplete=()=>ok(value);tx.onabort=()=>fail(tx.error||Error('Не удалось сохранить установку.'));
  });
}
export async function openClient(trust){
  requireThat(trust.schema===1&&['test','production'].includes(trust.environment)&&Object.keys(trust.keys).length,'Установщик ещё не настроил доверие к серверу.');
  const url=new URL(trust.api);requireThat(url.origin===trust.api&&(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)),'Требуется защищённый адрес сервера.');
  const modify=await stateStore(trust);let d=await modify(old=>old);
  if(!d){
    const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
    const {x,y}=await crypto.subtle.exportKey('jwk',pair.publicKey),key={kty:'EC',crv:'P-256',x,y};
    const thumb=await hash(enc.encode(JSON.stringify(key)));d=await modify(old=>old||{key,privateKey:pair.privateKey,thumb,id:'',permit:null,highwater:0});
  }
  const sign=data=>crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},d.privateKey,data);
  const proof=crypto.getRandomValues(new Uint8Array(32)),pub=await crypto.subtle.importKey('jwk',d.key,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  requireThat(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,await sign(proof),proof),'Ключ установки недоступен.');
  requireThat(d.thumb===await hash(enc.encode(JSON.stringify(d.key))),'Нарушена привязка ключа.');
  async function call(action,data={}){
    const {id,nonce}=await request(trust.api,'challenge');
    const message=enc.encode(JSON.stringify([1,trust.environment,action,trust.product,d.id,id,nonce,data]));
    return request(trust.api,action,{key:d.key,id,signature:encode(await sign(message)),product:trust.product,device:d.id,data},action==='download');
  }
  async function local(){
    d=await modify(old=>old);
    const now=Date.now(),claims=await checkPermit(d.permit,trust,d,now,d.highwater);
    d=await modify(old=>({...old,highwater:Math.max(old.highwater,now)}));return claims;
  }
  async function sync(code){
    d=await modify(old=>old);
    try{
      const answer=await call(code?'activate':'refresh',code?{code}:{});
      const claims=await checkPermit(answer.permit,trust,{...d,id:answer.device},Date.now(),0);
      requireThat(Math.abs(claims.issued_at-Date.now())<300000,'Сверьте время Windows или телефона с сервером.');
      d=await modify(old=>({...old,id:answer.device,permit:answer.permit,highwater:Math.max(claims.issued_at,Date.now())}));return claims;
    }catch(error){
      if(!code&&error.status===403&&['EXPIRED','SUSPENDED','REVOKED','DEVICE','AUDIENCE'].includes(error.code))
        d=await modify(old=>({...old,permit:null}));
      throw error;
    }
  }
  async function detach(){
    await call('detach');d=await modify(old=>({...old,permit:null}));
  }
  return {local,sync,call,detach,catalog:()=>request(trust.api,'catalog?product='+encodeURIComponent(trust.product)+'&channel='+encodeURIComponent(trust.channel||'test')),get device(){return d.id}};
}
