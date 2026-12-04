import {openClient,requireThat,signedClaims,hash} from './license.mjs';
const date=t=>t?new Date(t).toLocaleString('ru-RU'):'без ограничения';
const trust=await fetch('./trust.json',{cache:'no-store'}).then(r=>r.json()).catch(()=>null);
const hint=document.querySelector('#hint'),status=document.querySelector('#status'),gate=document.querySelector('#gate');
let client,claims,timer,lastAttempt=0,checking=false,offline=false;
const work=new URL(location.href).searchParams.get('work')==='1';
function message(s){hint.textContent=s}
function show(c){
  claims=c;status.textContent=c?'Разрешение действует':'Требуется активация или продление';
  document.querySelector('#open').hidden=!c;
  document.querySelector('#info').textContent=c?'Активирована '+date(c.activated_at)+' · Действует до '+date(c.expires_at)+' · Проверена '+date(c.issued_at)+' · Автономно до '+date(c.offline_until):'';
  if(c&&c.expires_at&&c.expires_at-Date.now()<=7*86400000)status.textContent+=' · осталось дней: '+Math.ceil((c.expires_at-Date.now())/86400000);
}
function lock(reason){
  const frame=document.querySelector('iframe');if(frame){frame.remove();gate.hidden=false}
  clearTimeout(timer);show(null);message(reason);
}
async function verify(force=false){
  if(checking||!client)return;checking=true;
  try{
    if(client.device&&(force||Date.now()-lastAttempt>(offline?5:60)*60000)){lastAttempt=Date.now();try{await client.sync();offline=false}catch(e){if(e.status===403&&['EXPIRED','SUSPENDED','REVOKED','DEVICE','AUDIENCE'].includes(e.code)){lock(e.message);return}offline=true;message(e.status?e.message:'Сервер недоступен. Проверяем автономный допуск.')}}
    const c=await client.local();if(!c.features.includes('work')){lock('Тариф этой установки не включает работу в Кухонном бюро.');return}
    show(c);clearTimeout(timer);timer=setTimeout(()=>{lock('Автономный допуск закончился. Проверяем продление.');void verify(true)},Math.max(1,c.offline_until-Date.now()));
  }catch(e){lock(e.message)}finally{checking=false}
}
async function openWork(){
  const c=await client.local();requireThat(c.features.includes('work'),'Редакция без права работы.');
  const existing=document.querySelector('iframe');if(existing){gate.hidden=true;existing.hidden=false;return}
  const frame=document.createElement('iframe');frame.title='Рабочее место Кухонного бюро';
  // The trusted application is parser-loaded, retaining its original classic/defer/module order.
  const shell=await fetch('workspace.json').then(r=>r.json());
  requireThat((await client.local()).features.includes('work'),'Редакция без права работы.');frame.srcdoc=shell;document.querySelector('main').append(frame);gate.hidden=true;
}
function action(id,fn){document.querySelector(id).onclick=async e=>{const b=e.currentTarget;b.disabled=true;try{await fn()}catch(err){message(err.message)}finally{b.disabled=false}}}
action('#open',openWork);
action('#license',async()=>{const f=document.querySelector('iframe');if(f){gate.hidden=!gate.hidden;f.hidden=!gate.hidden}await verify()});
action('#activate',async()=>{const input=document.querySelector('#code');try{await client.sync(input.value.trim());lastAttempt=Date.now();offline=false;message('Активация подтверждена сервером.');await verify()}finally{input.value=''}});
action('#refresh',()=>verify(true));
action('#send',async()=>{const input=document.querySelector('#question');const result=await client.call('support',{kind:document.querySelector('#kind').value,message:input.value,forward:document.querySelector('#forward').checked});message('Обращение принято · '+result.id);input.value=''});
action('#inbox',async()=>{const {tickets,notices=[],history=[]}=await client.call('inbox');message([...notices.map(n=>n.body),...tickets.map(t=>{const replies=history.filter(r=>r.ticket===t.id).reverse().map(r=>date(r.at)+' · '+r.body);return t.message+' — '+(replies.join(' / ')||t.answer||'ожидает ответа')})].join('\n')||'Сообщений пока нет.')});
action('#prefs',async()=>{await client.call('preferences',{reminders:document.querySelector('#reminders').checked});message('Выбор сохранён.')});
action('#docs',async()=>{const {documents}=await client.catalog(),container=document.querySelector('#documents');container.replaceChildren();
  if(!documents.length)container.textContent='Опубликованных редакций пока нет.';
  for(const doc of documents){const heading=document.createElement('h3'),text=document.createElement('p'),accept=document.createElement('button');heading.textContent=doc.title+' · '+doc.version;text.textContent=doc.body;accept.textContent='Принять эту редакцию';
    accept.onclick=async()=>{try{await client.call('consent',{document:doc.id});accept.disabled=true;message('Согласие зарегистрировано.')}catch(e){message(e.message)}};container.append(heading,text,accept)}
});
action('#detach',async()=>{if(confirm('Отвязать эту установку? Для нового устройства понадобится код владельца. Рецепты хранятся на этом устройстве.')){await client.detach();lock('Установка отвязана.')}});
action('#updates',async()=>{const cat=await client.catalog();if(!cat.release)return message('В выбранном канале пока нет обновлений.');
  const r=await signedClaims(cat.release,trust,'release');requireThat(r.api===1&&r.channel===(trust.channel||'test')&&(r.url===null||new URL(r.url).protocol==='https:'),'Обновление несовместимо.');
  const bucket=parseInt((await hash(new TextEncoder().encode(client.device))).slice(0,8),16)%100;
  requireThat(client.device&&bucket<r.rollout,'Эта установка пока вне очереди обновления.');
  if(!confirm('Скачать проверенный архив версии '+r.version+'?'))return;
  message('Загрузка архива…');const response=r.url===null?await client.call('download',{sha256:r.sha256,channel:r.channel}):await fetch(r.url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(120000)});requireThat(response.ok,'Ошибка загрузки.');
  const reader=response.body.getReader(),chunks=[];let total=0;try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;requireThat(total<=96*1024*1024,'Архив превышает лимит 96 МиБ.');chunks.push(value);message('Загружено '+Math.ceil(total/1024)+' КиБ')}}finally{await reader.cancel().catch(()=>{})}
  const blob=new Blob(chunks);requireThat(await hash(await blob.arrayBuffer())===r.sha256,'Контрольная сумма архива не совпала.');
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='SM-update.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);message('Архив проверен. После установки перезапустите приложение.');
});
try{
  requireThat(trust,'Отсутствует комплект доверия. Запустите SETUP.cmd на сервере и откройте подготовленный клиент.');client=await openClient(trust);await verify(true);document.querySelector('#activate').disabled=false;
  if(claims&&(!new URL(location.href).searchParams.has('license')||work))await openWork();
  setInterval(()=>verify(),30000);addEventListener('online',()=>verify(true));document.addEventListener('visibilitychange',()=>{if(!document.hidden)verify()});
}catch(e){lock(e.message)}
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>message('Автономная загрузка в этом браузере недоступна.'));
fetch('./build-info.json').then(r=>r.json()).then(b=>document.querySelector('#build').textContent=b.product+' · '+b.version+' · '+b.commit.slice(0,12)+' · '+b.builtAt+' · Канал '+b.channel+' · API '+b.api+' · Схема БД центра '+b.schema+' · '+b.changes+' · Поддержка: '+b.support).catch(()=>{});
