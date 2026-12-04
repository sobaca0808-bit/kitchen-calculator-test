const $=s=>document.querySelector(s),el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text??''});
const names={dashboard:'Главная',products:'Продукты',licenses:'Лицензии',plans:'Тарифы',owners:'Пользователи и устройства',finance:'Финансы',updates:'Обновления',support:'Поддержка',notifications:'Уведомления',security:'Безопасность',legal:'Документы',server:'Сервер'};
const labels={failed:'Неудачные доставки',loginFailures:'Отказы входа за сутки',diskWarning:'Место на диске',certificate:'Сертификат HTTPS',logo:'Логотип PNG, JPG или WebP',priority:'Приоритет',ticket:'Обращение',promo:'Промокод',promotion:'Применённый промокод',discountPct:'Скидка, %',price:'Согласованная цена в копейках',organizations:'Организации',newDevices:'Новые установки за период',newTickets:'Обращения за период',expiring:'Окончание в течение недели',createdState:'Созданные',freeMiB:'Свободно на диске, МиБ',platform:'Платформа',editions:'Редакции через запятую',modules:'Модули через запятую',intervals:'Дней до окончания, через запятую',name:'Название',count:'Количество',id:'Идентификатор',kind:'Тип',status:'Состояние',version:'Версия',owner:'Владелец',product:'Продукт',plan:'Тариф',first:'Активация',end:'Окончание',created:'Создано',at:'Время',org:'Организация',branch:'Филиал',label:'Имя',policy:'Условия',details:'Описание',license:'Лицензия',amount:'Сумма в мин. единицах',currency:'Валюта',external:'Внешний номер',channel:'Канал',message:'Сообщение',answer:'Ответ',role:'Роль',actor:'Автор',action:'Операция',reason:'Причина',subject:'Объект',attempts:'Попытки',next:'Следующая попытка',text:'Текст',effective:'Действует с',title:'Заголовок',database:'База данных',environment:'Среда',schema:'Схема',pending:'Очередь',lastBackup:'Последняя копия',devices:'Устройства',features:'Возможности',trialDays:'Дней пробного периода',offlineDays:'Дней автономной работы',seats:'Рабочие места',priceMinor:'Цена в копейках',ids:'Номера лицензий через запятую',operation:'Действие',days:'Дней продления',password:'Подтверждение паролем',requestId:'Номер запроса',newPassword:'Пароль нового сотрудника',body:'Текст документа',notes:'Примечания к версии',url:'HTTPS-адрес файла',sha256:'SHA-256',rollout:'Доля установок, %',device:'Установка',support:'Контакт поддержки',description:'Описание',active:'Привязка',admins:'Сотрудники',payments:'Платежи',tickets:'Обращения',owners:'Подтверждённые владельцы',products:'Продукты',licenses:'Лицензии',manifest:'Подписанный манифест',document:'Редакция документа'};
const display={low:'Низкий',normal:'Обычный',high:'Высокий',single:'Самостоятельный',complex:'Комплекс',created:'Создана',active:'Активна',expired:'Истекла',suspended:'Приостановлена',revoked:'Отозвана',local:'Локальный',draft:'Черновик',published:'Опубликован',archived:'Архив',trial:'Пробная',free:'Бесплатная',subscription:'Подписка',perpetual:'Бессрочная',test:'Тестовая',term:'Срочная',individual:'Индивидуальная',gift:'Подарочная',demo:'Демонстрационная',service:'Служебная',partner:'Партнёрская',corporate:'Корпоративная',owner:'Владелец',auditor:'Аудитор',support:'Поддержка',suspend:'Приостановить',resume:'Восстановить',extend:'Продлить',revoke:'Отозвать',charge:'Начисление',payment:'Оплата',refund:'Возврат',open:'Открыто',answered:'Есть ответ',pending:'В очереди',production:'Рабочая',stable:'Стабильный'};
const actions={products:[['product','Подключить продукт','id name kind platform editions modules logo description support'],['publish','Опубликовать','product'],['archive','В архив','product']],plans:[['plan','Новая версия тарифа','product trialDays offlineDays devices seats features priceMinor currency discountPct promo']],owners:[['owner','Создать владельца и код','label org branch'],['detach','Отвязать установку','device']],licenses:[['issue','Выдать лицензию','owner product kind end promo'],['licenses','Изменить лицензии','ids operation days'],['replan','Заменить версию тарифа','license plan']],finance:[['payment','Учесть операцию','license external kind amount currency']],updates:[['release','Подписать версию','product version channel url sha256 notes rollout']],support:[['answer','Ответить на обращение','id answer'],['priority','Изменить приоритет','id priority']],notifications:[['template','Сохранить шаблон','id text'],['reminders','Интервалы напоминаний','intervals'],['retry','Повторить неудачную доставку','id']],security:[['admin','Добавить сотрудника','name role newPassword']],legal:[['document','Опубликовать редакцию','product title version body effective']]};
let me,section='dashboard',page=1,q='',sub='',serial=0,dirty=false;
const msg=s=>$('#message').textContent=s;
async function api(path,method='GET',data){const r=await fetch('/admin/v1/'+path,{method,headers:method==='POST'?{'Content-Type':'application/json','X-CSRF-Token':me?.csrf||''}:{},body:data?JSON.stringify(data):undefined});const v=await r.json();if(!r.ok)throw Error(v.message||'Ошибка сервера');return v}
function button(text,fn){const b=el('button',text);b.type='button';b.onclick=async()=>{try{await fn()}catch(e){msg(e.message)}};return b}
function active(){for(const b of document.querySelectorAll('nav button'))b.setAttribute('aria-current',b.dataset.section===section?'page':'false')}
function home(){ $('#login').hidden=true;$('#workspace').hidden=false;const nav=$('nav');nav.replaceChildren();for(const [id,title] of Object.entries(names)){if(me.role==='support'&&!['dashboard','support','owners','licenses'].includes(id))continue;const b=button(title,()=>{section=id;sub='';q='';sort='';page=1;msg('');return render()});b.dataset.section=id;nav.append(b)}return render()}
function cell(key,value){if(value==null)return '—';if(['at','first','end','effective','created','next','lastBackup'].includes(key)&&Number(value)>0)return new Date(Number(value)).toLocaleString('ru-RU');if(['policy','details'].includes(key)){const obj=JSON.parse(value);return Object.entries(obj).map(([k,v])=>(labels[k]||k)+' · '+v).join(' / ')}return Object.hasOwn(display,value)?display[value]:String(value)}
let period=30,sort='',direction='asc';
async function render(){const token=++serial;active();$('#heading').textContent=names[section];const tools=$('#tools');tools.replaceChildren();const source=sub||section;
 if(section==='dashboard'){const select=el('select');select.setAttribute('aria-label','Период');for(const d of [7,30,90,365])select.add(new Option('За '+d+' дн.',String(d)));select.value=String(period);select.onchange=()=>{period=Number(select.value);render().catch(e=>msg(e.message))};tools.append(select)}
 if(!['dashboard','server'].includes(section)){const input=el('input');input.type='search';input.placeholder='Найти запись';input.value=q;input.setAttribute('aria-label','Найти запись');tools.append(input,button('Найти',()=>{q=input.value;page=1;return render()}));input.onkeydown=e=>{if(e.key==='Enter'){q=input.value;page=1;render().catch(e=>msg(e.message))}}}
 const extra={support:['threads','История ответов'],finance:['quotes','Согласованные цены'],owners:['devices','Установки'],legal:['consents','Принятые редакции'],notifications:['templates','Шаблоны']}[section];
 if(extra)tools.append(button(sub?'К списку':extra[1],()=>{sub=sub?'':extra[0];page=1;return render()}));
 const rows=await api('view/'+source+'?page='+page+'&period='+period+'&sort='+encodeURIComponent(sort)+'&direction='+direction+'&q='+encodeURIComponent(q));if(token!==serial)return;
 const host=$('#rows');host.replaceChildren();
 if(section==='dashboard'){const grid=el('div');grid.className='metrics';rows.forEach(r=>{const box=el('article');box.append(el('span',r.name==='created'?'Созданы':display[r.name]||labels[r.name]||r.name),el('b',r.count));const target=({devices:'owners',newDevices:'owners',organizations:'owners',expiring:'licenses',tickets:'support',newTickets:'support',payments:'finance'})[r.name]||(['created','active','expired','suspended','revoked'].includes(r.name)?'licenses':r.name);
 const nav=document.querySelector('nav [data-section="'+target+'"]');if(nav)box.append(button('Подробнее',()=>{nav.click()}));grid.append(box)});host.append(grid)}
 else if(source==='products'&&rows.length){const grid=el('div');grid.className='metrics';for(const r of rows.slice(0,50)){const card=el('article'),d=JSON.parse(r.details);
 if(d.logo){const img=el('img');img.src=d.logo;img.width=img.height=48;img.alt='';card.append(img)}
 card.append(el('h3',r.name),el('code',r.id),el('p',(display[r.kind]||r.kind)+' · '+(display[r.status]||r.status)));if(d.description)card.append(el('p',d.description));if(d.modules?.length)card.append(el('p',d.modules.join(', ')));grid.append(card)}host.append(grid)}
 else if(!rows.length)host.append(el('p','Записей пока нет.'));
 else{const wrap=el('div');wrap.className='table';const t=el('table'),h=el('tr');Object.keys(rows[0]).forEach(k=>{const th=el('th');th.append(button((labels[k]||k)+(sort===k?(direction==='asc'?' ↑':' ↓'):''),()=>{direction=sort===k&&direction==='asc'?'desc':'asc';sort=k;page=1;return render()}));h.append(th)});t.append(h);for(const r of rows.slice(0,50)){const tr=el('tr');Object.entries(r).forEach(([k,v])=>tr.append(el('td',cell(k,v))));t.append(tr)}wrap.append(t);host.append(wrap)}
 const pg=$('#paging');pg.replaceChildren();if(page>1)pg.append(button('Назад',()=>{page--;return render()}));if(rows.length>50)pg.append(button('Далее',()=>{page++;return render()}));
 const panel=$('#actions');panel.replaceChildren();if(me.role==='owner'||(me.role==='support'&&section==='support'))for(const item of actions[section]||[])panel.append(button(item[1],()=>form(item)));
 if(section==='products'&&me.role==='owner')panel.append(button('Скачать комплект доверия',async()=>{const id=prompt('Идентификатор продукта');if(id)download('sm-trust.json',await api('kit?product='+encodeURIComponent(id)))}));
 if(section==='updates'&&me.role==='owner')panel.append(button('Загрузить ZIP в закрытое хранилище',()=>{
   const product=prompt('Идентификатор продукта');if(!product)return;
   const file=el('input');file.type='file';file.accept='.zip';file.onchange=async()=>{try{const archive=file.files[0];if(!archive)return;
     const r=await fetch('/admin/v1/artifact?product='+encodeURIComponent(product),{method:'POST',headers:{'Content-Type':'application/zip','X-CSRF-Token':me.csrf},body:archive});const v=await r.json();if(!r.ok)throw Error(v.message);
     msg('Архив загружен. Укажите его SHA-256 при подписании версии и оставьте поле HTTPS-адреса пустым. '+v.sha256)}catch(e){msg(e.message)}};file.click();
 }));
 if(section==='server'){panel.append(el('p','Запуск, перенос и восстановление описаны в START.txt установочного комплекта.'),button('Паспорт сборки',async()=>msg(JSON.stringify(await api('build'),null,2))))}
 if(['licenses','finance'].includes(section))panel.append(button('Экспорт выборки JSON',async()=>{
   const all=new Map();let batch;
   for(let p=1;;p++){batch=await api('view/'+source+'?page='+p+'&q='+encodeURIComponent(q));for(const r of batch.slice(0,50))all.set(r.id||r.license,r);if(batch.length<=50)break}
   download(source+'.json',Array.from(all.values()));
 }));
}
async function productLogo(file){
 if(!file.size)return '';
 if(file.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Выберите PNG, JPG или WebP до 2 МиБ.');
 const bitmap=await createImageBitmap(file);try{
 const canvas=document.createElement('canvas');canvas.width=canvas.height=56;
 const scale=Math.min(56/bitmap.width,56/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;
 canvas.getContext('2d').drawImage(bitmap,(56-w)/2,(56-h)/2,w,h);return canvas.toDataURL('image/png');
 }finally{bitmap.close()}
}
function download(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function form([action,title,fields]){
 const f=$('#edit'),host=$('#fields');f.querySelector('h2').textContent=title;host.replaceChildren();
 const opts={priority:['low','normal','high'],kind:action==='product'?['single','complex']:action==='payment'?['payment','refund','charge']:['trial','individual','complex','term','free','perpetual','subscription','gift','demo','test','service','partner','corporate'],channel:['test','stable'],operation:['extend','suspend','resume','revoke'],role:['support','auditor','owner']};
 for(const k of [...fields.split(' '),'reason','password']){const label=el('label',labels[k]||k),i=el(opts[k]?'select':['body','text','answer','description','notes'].includes(k)?'textarea':'input');i.name=k;
 if(opts[k])opts[k].forEach(v=>i.add(new Option(display[v]||v,v)));else if(k==='logo'){i.type='file';i.accept='image/png,image/jpeg,image/webp'}else if(['newPassword','password'].includes(k)){i.type='password';i.autocomplete=k==='password'?'current-password':'new-password'}else if(['effective','end'].includes(k))i.type='date';else if(['devices','trialDays','offlineDays','seats','priceMinor','amount','rollout','discountPct','days'].includes(k))i.type='number';
 i.required=!['org','branch','end','description','support','days','logo','promo','discountPct','url','editions','modules'].includes(k);
 if(!opts[k])i.value=({trialDays:30,offlineDays:7,devices:1,seats:1,currency:'RUB',features:'work',rollout:100,priceMinor:0}[k]??'');
 label.append(i);host.append(label)}
 const requestId=crypto.randomUUID();dirty=false;f.oninput=()=>dirty=true;
 f.onsubmit=async e=>{e.preventDefault();const p=Object.fromEntries(new FormData(f)),{reason,password}=p;delete p.reason;delete p.password;
 for(const k of ['effective','end'])if(k in p)p[k]=p[k]?Date.parse(p[k]+'T00:00:00Z'):null;
 for(const k of ['discountPct','seats','amount','devices','days','rollout','trialDays','offlineDays','priceMinor'])if(k in p)p[k]=Number(p[k]);
 if(action==='reminders'){p.days=p.intervals.split(',').map(Number);delete p.intervals}
 for(const k of ['features','ids','editions','modules'])if(k in p)p[k]=p[k].split(',').map(s=>s.trim()).filter(Boolean);
 let preview='';
 if(action==='issue'){try{const quote=await api('quote?product='+encodeURIComponent(p.product)+'&promo='+encodeURIComponent(p.promo||''));p.expectedPlan=quote.plan;preview=' · Тариф v'+quote.version+', стоимость '+(quote.price/100).toFixed(2)+' '+quote.currency}catch(e){msg(e.message);return}}
 if(action==='product'&&p.logo){
   try{p.logo=await productLogo(p.logo)}catch(e){msg(e.message);return}
 }
 if(!confirm(title+preview+'? '+(p.ids?.join(', ')||p.product||p.label||'')+'\n'+reason))return;
 try{const r=await api('command','POST',{action,payload:p,password,reason,requestId});dirty=false;$('#dialog').close();msg(r.code?'ID владельца: '+r.id+' · Код (показывается один раз): '+r.code:r.otp?'Сохраните данные MFA отдельно: '+JSON.stringify(r):'Готово. '+(r.id||''));await render()}catch(e){alert(e.message)}};
 $('#dialog').showModal()
}
$('#cancel').onclick=()=>{if(!dirty||confirm('Закрыть форму с несохранёнными изменениями?')){dirty=false;$('#dialog').close()}};$('#dialog').oncancel=e=>{if(dirty&&!confirm('Отменить ввод?'))e.preventDefault();else dirty=false};
window.addEventListener('beforeunload',e=>{if(dirty)e.preventDefault()});
$('#auth').onsubmit=async e=>{e.preventDefault();try{me=await api('login','POST',Object.fromEntries(new FormData(e.target)));e.target.reset();msg('');await home()}catch(e){msg(e.message)}};
$('#leave').onclick=async()=>{try{await api('logout','POST',{});location.reload()}catch(e){msg(e.message)}};
api('me').then(v=>{me=v;return home()}).catch(()=>{});
